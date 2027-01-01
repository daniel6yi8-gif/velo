//! Paid by default. A client locks the full price before work starts. Once the lead worker marks the job
//! delivered, a review clock runs; if the client says nothing, anyone can release and every payee is paid
//! in one transaction. There is no admin, no upgrade and no way for Velo to move the money: the arbiter can
//! only split a job the client has objected to, and only between that job's payees and its client. If the arbiter
//! stays silent for five days, anyone can close the dispute with an even split.
//!
//! Velo uses it for scholarships: the client is the sponsor, the lead is the teacher who confirms that the class
//! reached its goal, and the other payees are the students.
#![no_std]
use soroban_sdk::{
    contract, contracterror, contractevent, contractimpl, contracttype, token::TokenClient,
    xdr::ToXdr, Address, BytesN, Env, Vec,
};

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum Error {
    NotFound = 1,
    BadTerms = 2,
    WrongStatus = 3,
    TooEarly = 4,
    TooLate = 5,
    NotAParty = 6,
    AlreadyPaid = 7,
    AlreadyFunded = 8,
}

#[contracttype]
#[derive(Copy, Clone, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum Status {
    Funded = 0,
    Delivered = 1,
    Disputed = 2,
    Released = 3,
    Refunded = 4,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Share {
    pub to: Address,
    /// What was agreed. Never changes.
    pub amount: i128,
    /// What this payee actually gets; lower than `amount` only after a settled dispute or a refund.
    pub due: i128,
    pub paid: bool,
    /// This payee agrees to give the money back.
    pub returns: bool,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Job {
    pub client: Address,
    /// The first share is the lead worker, who marks the job delivered.
    pub shares: Vec<Share>,
    pub total: i128,
    /// sha256 of the off-chain description both sides saw.
    pub terms: BytesN<32>,
    pub deliver_secs: u64,
    pub deliver_by: u64,
    pub review_secs: u64,
    /// When silence becomes consent. 0 until delivered.
    pub release_at: u64,
    /// When an unanswered dispute can be split evenly by anyone. 0 unless the client objected.
    pub split_at: u64,
    /// What goes back to the client, and whether their account could receive it.
    pub back: i128,
    pub back_paid: bool,
    pub status: Status,
}

#[contracttype]
enum Key {
    Token,
    Arbiter,
    Job(BytesN<32>),
}

#[contractevent]
pub struct Changed {
    #[topic]
    pub id: BytesN<32>,
    pub status: Status,
}

const MAX_SHARES: u32 = 8;
const MAX_TOTAL: i128 = 1_000_000 * 10_000_000; // 1M USDC; also keeps amount * total far inside i128
const HOUR: u64 = 3600;
const DAY: u64 = 24 * HOUR;
/// Longest review. The network keeps events for seven days, and the daily payout run finds jobs through them.
const MAX_REVIEW: u64 = 5 * DAY;
/// How long the arbiter has. After that nobody, Velo included, can keep the money frozen.
const ARBITER_SECS: u64 = 5 * DAY;

#[contract]
pub struct Jobs;

#[contractimpl]
impl Jobs {
    pub fn __constructor(env: Env, token: Address, arbiter: Address) {
        env.storage().instance().set(&Key::Token, &token);
        env.storage().instance().set(&Key::Arbiter, &arbiter);
    }

    /// The client locks the whole price. Terms can never change afterwards, and
    /// one client can fund the same terms only once, so a retry after a lost connection never pays twice.
    /// The delivery deadline counts from here.
    pub fn fund(
        env: Env,
        client: Address,
        payees: Vec<(Address, i128)>,
        terms: BytesN<32>,
        deliver_secs: u64,
        review_secs: u64,
    ) -> Result<BytesN<32>, Error> {
        client.require_auth();
        if payees.is_empty()
            || payees.len() > MAX_SHARES
            || !(60..=365 * DAY).contains(&deliver_secs)
            || !(60..=MAX_REVIEW).contains(&review_secs)
        {
            return Err(Error::BadTerms);
        }
        let mut shares = Vec::new(&env);
        let mut total: i128 = 0;
        for (to, amount) in payees.iter() {
            if amount <= 0
                || amount > MAX_TOTAL
                || to == client
                || to == env.current_contract_address()
            {
                return Err(Error::BadTerms);
            }
            total += amount;
            shares.push_back(Share {
                to,
                amount,
                due: amount,
                paid: false,
                returns: false,
            });
        }
        if total > MAX_TOTAL {
            return Err(Error::BadTerms);
        }
        let id = job_id(&env, &client, &terms);
        if env.storage().persistent().has(&Key::Job(id.clone())) {
            return Err(Error::AlreadyFunded);
        }
        let job = Job {
            client: client.clone(),
            shares,
            total,
            terms,
            deliver_secs,
            deliver_by: env.ledger().timestamp() + deliver_secs,
            review_secs,
            release_at: 0,
            split_at: 0,
            back: 0,
            back_paid: false,
            status: Status::Funded,
        };
        save(&env, &id, &job);
        token(&env).transfer(&client, env.current_contract_address(), &total);
        Ok(id)
    }

    /// The lead worker hands over the work; the review clock starts.
    pub fn deliver(env: Env, id: BytesN<32>) -> Result<(), Error> {
        let mut job = load(&env, &id)?;
        lead(&job).require_auth();
        expect(&job, &[Status::Funded])?;
        let now = env.ledger().timestamp();
        if now > job.deliver_by {
            return Err(Error::TooLate);
        }
        for i in 0..job.shares.len() {
            let mut s = job.shares.get_unchecked(i);
            s.returns = false; // consent given before the work was handed over no longer counts
            job.shares.set(i, s);
        }
        job.release_at = now + job.review_secs;
        job.status = Status::Delivered;
        save(&env, &id, &job);
        Ok(())
    }

    /// The client accepts, at any point before the money has moved. Also how a client drops an objection.
    pub fn approve(env: Env, id: BytesN<32>) -> Result<(), Error> {
        let job = load(&env, &id)?;
        job.client.require_auth();
        expect(&job, &[Status::Funded, Status::Delivered, Status::Disputed])?;
        pay_out(&env, &id, job);
        Ok(())
    }

    /// Silence is consent: after the review window anyone can trigger the payout.
    pub fn release(env: Env, id: BytesN<32>) -> Result<(), Error> {
        let job = load(&env, &id)?;
        expect(&job, &[Status::Delivered])?;
        if env.ledger().timestamp() < job.release_at {
            return Err(Error::TooEarly);
        }
        pay_out(&env, &id, job);
        Ok(())
    }

    /// The client objects inside the review window; the money stays locked until the two sides or the arbiter settle it.
    pub fn object(env: Env, id: BytesN<32>) -> Result<(), Error> {
        let mut job = load(&env, &id)?;
        job.client.require_auth();
        expect(&job, &[Status::Delivered])?;
        if env.ledger().timestamp() >= job.release_at {
            return Err(Error::TooLate);
        }
        job.split_at = env.ledger().timestamp() + ARBITER_SECS;
        job.status = Status::Disputed;
        save(&env, &id, &job);
        Ok(())
    }

    /// Everything goes back to the client: by the client if nothing was delivered in time, or once every
    /// payee has agreed. No payee, not even the lead, can give up another payee's share.
    pub fn refund(env: Env, id: BytesN<32>, by: Address) -> Result<(), Error> {
        by.require_auth();
        let mut job = load(&env, &id)?;
        expect(&job, &[Status::Funded, Status::Delivered, Status::Disputed])?;
        if by == job.client {
            expect(&job, &[Status::Funded])?;
            if env.ledger().timestamp() <= job.deliver_by {
                return Err(Error::TooEarly);
            }
        } else {
            let (mut party, mut all) = (false, true);
            for i in 0..job.shares.len() {
                let mut s = job.shares.get_unchecked(i);
                if s.to == by {
                    party = true;
                    s.returns = true;
                }
                all &= s.returns;
                job.shares.set(i, s);
            }
            if !party {
                return Err(Error::NotAParty);
            }
            if !all {
                save(&env, &id, &job);
                return Ok(());
            }
        }
        settle(&env, &id, job, 0);
        Ok(())
    }

    /// A payee takes back their agreement to return the money. Possible for as long as the job is open.
    pub fn keep_share(env: Env, id: BytesN<32>, by: Address) -> Result<(), Error> {
        by.require_auth();
        let mut job = load(&env, &id)?;
        expect(&job, &[Status::Funded, Status::Delivered, Status::Disputed])?;
        let mut party = false;
        for i in 0..job.shares.len() {
            let mut s = job.shares.get_unchecked(i);
            if s.to == by {
                party = true;
                s.returns = false;
                job.shares.set(i, s);
            }
        }
        if !party {
            return Err(Error::NotAParty);
        }
        save(&env, &id, &job);
        Ok(())
    }

    /// Disputed jobs only. `to_workers` is split between the payees in their agreed proportions; the rest returns to the client.
    pub fn resolve(env: Env, id: BytesN<32>, to_workers: i128) -> Result<(), Error> {
        arbiter(&env).require_auth();
        let job = load(&env, &id)?;
        expect(&job, &[Status::Disputed])?;
        if to_workers < 0 || to_workers > job.total {
            return Err(Error::BadTerms);
        }
        settle(&env, &id, job, to_workers);
        Ok(())
    }

    /// The arbiter never answered: anyone can close the dispute with an even split between the workers and the client.
    pub fn split(env: Env, id: BytesN<32>) -> Result<(), Error> {
        let job = load(&env, &id)?;
        expect(&job, &[Status::Disputed])?;
        if env.ledger().timestamp() < job.split_at {
            return Err(Error::TooEarly);
        }
        let half = job.total / 2;
        settle(&env, &id, job, half);
        Ok(())
    }

    /// Retry a share whose account could not receive it at release (for example, no USDC trustline yet).
    pub fn claim(env: Env, id: BytesN<32>, index: u32) -> Result<(), Error> {
        let mut job = load(&env, &id)?;
        expect(&job, &[Status::Released])?;
        let mut s = job.shares.get(index).ok_or(Error::NotFound)?;
        if s.paid {
            return Err(Error::AlreadyPaid);
        }
        s.paid = true;
        job.shares.set(index, s.clone());
        save(&env, &id, &job);
        token(&env).transfer(&env.current_contract_address(), &s.to, &s.due);
        Ok(())
    }

    /// The same retry for money owed back to the client.
    pub fn claim_back(env: Env, id: BytesN<32>) -> Result<(), Error> {
        let mut job = load(&env, &id)?;
        expect(&job, &[Status::Released, Status::Refunded])?;
        if job.back == 0 || job.back_paid {
            return Err(Error::AlreadyPaid);
        }
        job.back_paid = true;
        save(&env, &id, &job);
        token(&env).transfer(&env.current_contract_address(), &job.client, &job.back);
        Ok(())
    }

    /// The job this client already funded with these terms, if any.
    pub fn find(env: Env, client: Address, terms: BytesN<32>) -> Option<BytesN<32>> {
        let id = job_id(&env, &client, &terms);
        env.storage()
            .persistent()
            .has(&Key::Job(id.clone()))
            .then_some(id)
    }

    pub fn get(env: Env, id: BytesN<32>) -> Result<Job, Error> {
        env.storage()
            .persistent()
            .get(&Key::Job(id))
            .ok_or(Error::NotFound)
    }
}

/// Derived, not counted: a shared counter would make clients who lock at the same moment fail each other.
fn job_id(env: &Env, client: &Address, terms: &BytesN<32>) -> BytesN<32> {
    let mut seed = client.to_xdr(env);
    seed.append(&terms.clone().into());
    env.crypto().sha256(&seed).into()
}

/// Splits the money between the workers (in their agreed proportions) and the client, and closes the job.
fn settle(env: &Env, id: &BytesN<32>, mut job: Job, to_workers: i128) {
    let mut given = 0;
    for i in 0..job.shares.len() {
        let mut s = job.shares.get_unchecked(i);
        s.due = s.amount * to_workers / job.total;
        given += s.due;
        job.shares.set(i, s);
    }
    job.back = job.total - given; // includes rounding dust
    job.back_paid = job.back > 0 && send(env, &job.client, job.back);
    if given == 0 {
        job.status = Status::Refunded;
        save(env, id, &job);
    } else {
        pay_out(env, id, job);
    }
}

fn pay_out(env: &Env, id: &BytesN<32>, mut job: Job) {
    job.status = Status::Released;
    for i in 0..job.shares.len() {
        let mut s = job.shares.get_unchecked(i);
        s.paid = s.due == 0 || send(env, &s.to, s.due);
        job.shares.set(i, s);
    }
    save(env, id, &job);
}

/// One account that can't receive must not hold up everyone else: what it is owed stays claimable.
fn send(env: &Env, to: &Address, amount: i128) -> bool {
    matches!(
        token(env).try_transfer(&env.current_contract_address(), to, &amount),
        Ok(Ok(()))
    )
}

fn load(env: &Env, id: &BytesN<32>) -> Result<Job, Error> {
    env.storage()
        .persistent()
        .get(&Key::Job(id.clone()))
        .ok_or(Error::NotFound)
}

fn save(env: &Env, id: &BytesN<32>, job: &Job) {
    keep(env, &Key::Job(id.clone()), job);
    let max = env.storage().max_ttl();
    env.storage().instance().extend_ttl(max, max);
    Changed {
        id: id.clone(),
        status: job.status,
    }
    .publish(env);
}

fn keep<V: soroban_sdk::IntoVal<Env, soroban_sdk::Val>>(env: &Env, key: &Key, value: &V) {
    let store = env.storage().persistent();
    store.set(key, value);
    let max = env.storage().max_ttl();
    store.extend_ttl(key, max, max);
}

fn expect(job: &Job, any: &[Status]) -> Result<(), Error> {
    if any.contains(&job.status) {
        Ok(())
    } else {
        Err(Error::WrongStatus)
    }
}

fn lead(job: &Job) -> Address {
    job.shares.get_unchecked(0).to
}

fn token(env: &Env) -> TokenClient<'_> {
    TokenClient::new(
        env,
        &env.storage()
            .instance()
            .get::<_, Address>(&Key::Token)
            .unwrap(),
    )
}

fn arbiter(env: &Env) -> Address {
    env.storage().instance().get(&Key::Arbiter).unwrap()
}

#[cfg(test)]
mod test;
