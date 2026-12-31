extern crate std;
use super::*;
use soroban_sdk::{
    testutils::{Address as _, IssuerFlags, Ledger, MockAuth, MockAuthInvoke},
    token::StellarAssetClient,
    vec, IntoVal,
};

const REVIEW: u64 = 5 * DAY;
struct T<'a> {
    offers: core::cell::Cell<u8>,
    env: Env,
    jobs: JobsClient<'a>,
    token: TokenClient<'a>,
    sac: StellarAssetClient<'a>,
    client: Address,
    lead: Address,
    sub: Address,
    arbiter: Address,
}

fn setup<'a>() -> T<'a> {
    let env = Env::default();
    env.mock_all_auths();
    env.ledger().set_timestamp(1_000_000);
    let issued = env.register_stellar_asset_contract_v2(Address::generate(&env));
    issued.issuer().set_flag(IssuerFlags::RevocableFlag); // lets a test freeze one payee
    let asset = issued.address();
    let (client, lead, sub, arbiter) = (
        Address::generate(&env),
        Address::generate(&env),
        Address::generate(&env),
        Address::generate(&env),
    );
    let jobs = JobsClient::new(&env, &env.register(Jobs, (&asset, &arbiter)));
    let sac = StellarAssetClient::new(&env, &asset);
    sac.mint(&client, &5000);
    T {
        offers: Default::default(),
        token: TokenClient::new(&env, &asset),
        sac,
        env,
        jobs,
        client,
        lead,
        sub,
        arbiter,
    }
}
impl T<'_> {
    fn terms(&self) -> BytesN<32> {
        self.offers.set(self.offers.get() + 1); // every offer is different
        BytesN::from_array(&self.env, &[self.offers.get(); 32])
    }
    fn now(&self) -> u64 {
        self.env.ledger().timestamp()
    }
    fn fund(&self) -> BytesN<32> {
        self.jobs.fund(
            &self.client,
            &vec![
                &self.env,
                (self.lead.clone(), 1500),
                (self.sub.clone(), 500),
            ],
            &self.terms(),
            &(10 * DAY),
            &REVIEW,
        )
    }
    fn wait(&self, s: u64) {
        self.env.ledger().set_timestamp(self.now() + s)
    }
    /// client, lead, sub, still locked
    fn money(&self) -> (i128, i128, i128, i128) {
        let b = |a: &Address| self.token.balance(a);
        (
            b(&self.client),
            b(&self.lead),
            b(&self.sub),
            b(&self.jobs.address),
        )
    }
}

#[test]
fn silence_pays_everyone_at_once() {
    let t = setup();
    let id = t.fund();
    assert_eq!(t.money(), (3000, 0, 0, 2000));
    t.jobs.deliver(&id);
    t.wait(REVIEW - 1);
    assert_eq!(t.jobs.try_release(&id), Err(Ok(Error::TooEarly)));
    t.wait(1);
    assert_eq!(t.jobs.try_object(&id), Err(Ok(Error::TooLate)));
    t.jobs.release(&id);
    assert_eq!(t.money(), (3000, 1500, 500, 0));
    assert_eq!(t.jobs.try_release(&id), Err(Ok(Error::WrongStatus)));
    assert_eq!(t.jobs.try_approve(&id), Err(Ok(Error::WrongStatus)));
    assert_eq!(t.jobs.try_claim(&id, &0), Err(Ok(Error::AlreadyPaid)));
    assert_eq!(t.jobs.try_refund(&id, &t.lead), Err(Ok(Error::WrongStatus)));
}

#[test]
fn only_the_right_person_can_act() {
    let t = setup();
    let id = t.fund();
    let stranger = Address::generate(&t.env);
    let (c, k) = (&t.jobs, &t.jobs.address);
    let auth = |who: &Address, name: &'static str, args| {
        t.env.mock_auths(&[MockAuth {
            address: who,
            invoke: &MockAuthInvoke {
                contract: k,
                fn_name: name,
                args,
                sub_invokes: &[],
            },
        }]);
    };
    auth(&t.client, "deliver", (id.clone(),).into_val(&t.env));
    assert!(c.try_deliver(&id).is_err());
    auth(&t.lead, "approve", (id.clone(),).into_val(&t.env));
    assert!(c.try_approve(&id).is_err());
    auth(
        &stranger,
        "refund",
        (id.clone(), stranger.clone()).into_val(&t.env),
    );
    assert_eq!(c.try_refund(&id, &stranger), Err(Ok(Error::NotAParty)));
    auth(
        &stranger,
        "refund",
        (id.clone(), t.lead.clone()).into_val(&t.env),
    );
    assert!(c.try_refund(&id, &t.lead).is_err());
    auth(&t.lead, "deliver", (id.clone(),).into_val(&t.env));
    c.deliver(&id);
    auth(&t.lead, "object", (id.clone(),).into_val(&t.env));
    assert!(c.try_object(&id).is_err());
    auth(&t.client, "object", (id.clone(),).into_val(&t.env));
    c.object(&id);
    auth(&t.client, "resolve", (id.clone(), 0i128).into_val(&t.env));
    assert!(c.try_resolve(&id, &0).is_err());
    assert_eq!(t.money().3, 2000);
}

#[test]
fn arbiter_cannot_touch_an_undisputed_job() {
    let t = setup();
    let id = t.fund();
    assert_eq!(t.jobs.try_resolve(&id, &0), Err(Ok(Error::WrongStatus)));
    t.jobs.deliver(&id);
    assert_eq!(t.jobs.try_resolve(&id, &0), Err(Ok(Error::WrongStatus)));
    assert_ne!(t.arbiter, t.client);
}

#[test]
fn objection_stops_the_clock_and_a_split_loses_nothing() {
    for (to_workers, want) in [
        (0, (5000, 0, 0, 0)),
        (2000, (3000, 1500, 500, 0)),
        (1001, (4000, 750, 250, 0)),
        (1, (5000, 0, 0, 0)),
    ] {
        let t = setup();
        let id = t.fund();
        t.jobs.deliver(&id);
        t.jobs.object(&id);
        t.wait(ARBITER_SECS - 1);
        assert_eq!(t.jobs.try_release(&id), Err(Ok(Error::WrongStatus)));
        assert_eq!(
            t.jobs.try_refund(&id, &t.client),
            Err(Ok(Error::WrongStatus))
        );
        assert_eq!(t.jobs.try_resolve(&id, &2001), Err(Ok(Error::BadTerms)));
        assert_eq!(t.jobs.try_resolve(&id, &-1), Err(Ok(Error::BadTerms)));
        t.jobs.resolve(&id, &to_workers);
        assert_eq!(t.money(), want);
    }
}

#[test]
fn the_two_sides_can_settle_a_dispute_themselves() {
    let t = setup();
    let (a, b) = (t.fund(), t.fund());
    for id in [&a, &b] {
        t.jobs.deliver(id);
        t.jobs.object(id);
    }
    t.jobs.approve(&a);
    t.jobs.refund(&b, &t.lead);
    t.jobs.refund(&b, &t.sub);
    assert_eq!(t.money(), (3000, 1500, 500, 0));
}

#[test]
fn client_gets_the_money_back_only_if_nothing_was_delivered() {
    let t = setup();
    let (a, b) = (t.fund(), t.fund());
    t.jobs.deliver(&b);
    assert_eq!(t.jobs.try_refund(&a, &t.client), Err(Ok(Error::TooEarly)));
    t.wait(10 * DAY + 1);
    assert_eq!(t.jobs.try_deliver(&a), Err(Ok(Error::TooLate)));
    assert_eq!(
        t.jobs.try_refund(&b, &t.client),
        Err(Ok(Error::WrongStatus))
    );
    t.jobs.refund(&a, &t.client);
    assert_eq!(t.money(), (3000, 0, 0, 2000)); // b is still locked for the workers
}

#[test]
fn one_blocked_payee_does_not_hold_up_the_rest() {
    let t = setup();
    let other = t.fund(); // its money must never cover the blocked share
    let id = t.fund();
    t.sac.set_authorized(&t.sub, &false);
    t.jobs.approve(&id);
    assert_eq!(t.money(), (1000, 1500, 0, 2500));
    assert!(t.jobs.try_claim(&id, &1).is_err());
    assert!(!t.jobs.get(&id).shares.get_unchecked(1).paid);
    t.sac.set_authorized(&t.sub, &true);
    t.jobs.claim(&id, &1);
    assert_eq!(t.jobs.try_claim(&id, &1), Err(Ok(Error::AlreadyPaid)));
    assert_eq!(t.money(), (1000, 1500, 500, 2000));
    assert_eq!(t.jobs.get(&other).status, Status::Funded);
}

#[test]
fn bad_terms_are_refused() {
    let t = setup();
    let e = &t.env;
    let try_fund = |p: Vec<(Address, i128)>, by: u64, review: u64| {
        t.jobs
            .try_fund(&t.client, &p, &t.terms(), &by, &review)
            .err()
    };
    let ok = vec![e, (t.lead.clone(), 100i128)];
    let soon = DAY;
    let bad = Some(Ok(Error::BadTerms));
    assert_eq!(try_fund(vec![e], soon, REVIEW), bad);
    assert_eq!(try_fund(vec![e, (t.lead.clone(), 0)], soon, REVIEW), bad);
    assert_eq!(
        try_fund(
            vec![e, (t.lead.clone(), 100), (t.sub.clone(), -50)],
            soon,
            REVIEW
        ),
        bad
    );
    assert_eq!(
        try_fund(
            vec![e, (t.lead.clone(), i128::MAX), (t.sub.clone(), i128::MAX)],
            soon,
            REVIEW
        ),
        bad
    );
    assert_eq!(
        try_fund(vec![e, (t.client.clone(), 100)], soon, REVIEW),
        bad
    );
    assert_eq!(try_fund(ok.clone(), 0, REVIEW), bad);
    assert_eq!(try_fund(ok.clone(), u64::MAX, REVIEW), bad);
    assert_eq!(try_fund(ok.clone(), soon, 0), bad);
    assert_eq!(try_fund(ok.clone(), soon, MAX_REVIEW + 1), bad);
    assert_eq!(try_fund(ok, soon, u64::MAX), bad);
    assert!(try_fund(vec![e, (t.lead.clone(), 9999)], soon, REVIEW).is_some()); // more than the client has
    assert_eq!(t.money(), (5000, 0, 0, 0));
    assert_eq!(t.jobs.try_get(&t.terms()).err(), Some(Ok(Error::NotFound)));
}

#[test]
fn the_lead_cannot_give_away_someone_elses_share() {
    let t = setup();
    let id = t.fund();
    t.jobs.refund(&id, &t.sub); // agreed before delivery: must not count afterwards
    t.jobs.deliver(&id);
    t.jobs.refund(&id, &t.lead);
    assert_eq!(t.money(), (3000, 0, 0, 2000));
    t.wait(REVIEW);
    t.jobs.refund(&id, &t.lead);
    t.jobs.release(&id);
    assert_eq!(t.money(), (3000, 1500, 500, 0));
}

#[test]
fn a_client_who_cannot_receive_does_not_block_the_workers() {
    let t = setup();
    let id = t.fund();
    t.jobs.deliver(&id);
    t.jobs.object(&id);
    t.sac.set_authorized(&t.client, &false);
    t.jobs.resolve(&id, &1000);
    assert_eq!(t.money(), (3000, 750, 250, 1000));
    assert!(t.jobs.try_claim_back(&id).is_err());
    t.sac.set_authorized(&t.client, &true);
    t.jobs.claim_back(&id);
    assert_eq!(t.jobs.try_claim_back(&id), Err(Ok(Error::AlreadyPaid)));
    assert_eq!(t.money(), (4000, 750, 250, 0));
}

#[test]
fn the_same_offer_is_never_funded_twice() {
    let t = setup();
    let (terms, pay) = (t.terms(), vec![&t.env, (t.lead.clone(), 100i128)]);
    assert_eq!(t.jobs.find(&t.client, &terms), None);
    let id = t.jobs.fund(&t.client, &pay, &terms, &DAY, &REVIEW);
    assert_eq!(t.jobs.find(&t.client, &terms), Some(id.clone()));
    assert_eq!(
        t.jobs.try_fund(&t.client, &pay, &terms, &DAY, &REVIEW),
        Err(Ok(Error::AlreadyFunded))
    );
    assert_eq!(t.jobs.find(&t.lead, &terms), None);
    assert_eq!(t.money(), (4900, 0, 0, 100));
    let job = t.jobs.get(&id);
    assert_eq!(job.deliver_by, t.now() + DAY);
    assert_eq!(t.jobs.try_claim_back(&id), Err(Ok(Error::WrongStatus)));
}

#[test]
fn clients_with_the_same_terms_get_separate_jobs() {
    let t = setup();
    let (terms, pay) = (t.terms(), vec![&t.env, (t.lead.clone(), 100i128)]);
    let other = Address::generate(&t.env);
    t.sac.mint(&other, &100);
    let a = t.jobs.fund(&t.client, &pay, &terms, &DAY, &REVIEW);
    let b = t.jobs.fund(&other, &pay, &terms, &DAY, &REVIEW);
    assert_ne!(a, b);
    t.jobs.approve(&b);
    assert_eq!(t.jobs.get(&a).status, Status::Funded);
    assert_eq!(t.jobs.find(&other, &terms), Some(b));
    assert_eq!(t.money(), (4900, 100, 0, 100));
}

#[test]
fn a_payee_can_change_their_mind_about_returning_the_money() {
    let t = setup();
    let id = t.fund();
    t.jobs.deliver(&id);
    t.jobs.refund(&id, &t.sub);
    t.jobs.object(&id);
    assert_eq!(
        t.jobs.try_keep_share(&id, &t.client),
        Err(Ok(Error::NotAParty))
    );
    t.jobs.keep_share(&id, &t.sub);
    t.jobs.refund(&id, &t.lead);
    assert_eq!(t.money(), (3000, 0, 0, 2000)); // the lead agreed, the sub no longer does
    t.env.mock_auths(&[]);
    assert!(t.jobs.try_keep_share(&id, &t.lead).is_err()); // nobody can change it for them
    t.env.mock_all_auths();
    t.jobs.resolve(&id, &2000);
    assert_eq!(t.money(), (3000, 1500, 500, 0));
    assert_eq!(
        t.jobs.try_keep_share(&id, &t.sub),
        Err(Ok(Error::WrongStatus))
    );
}

#[test]
fn a_silent_arbiter_cannot_freeze_the_money() {
    let t = setup();
    let id = t.fund();
    assert_eq!(t.jobs.try_split(&id), Err(Ok(Error::WrongStatus)));
    t.jobs.deliver(&id);
    t.wait(REVIEW - 1);
    assert_eq!(t.jobs.try_split(&id), Err(Ok(Error::WrongStatus)));
    t.jobs.object(&id);
    t.wait(ARBITER_SECS - 1);
    assert_eq!(t.jobs.try_split(&id), Err(Ok(Error::TooEarly)));
    t.wait(1);
    t.env.mock_auths(&[]); // anyone, with no signature from the people involved
    t.jobs.split(&id);
    assert_eq!(t.money(), (4000, 750, 250, 0));
    assert_eq!(t.jobs.try_split(&id), Err(Ok(Error::WrongStatus)));
}

#[test]
fn an_uneven_total_splits_without_losing_a_unit() {
    let t = setup();
    let pay = vec![&t.env, (t.lead.clone(), 2i128), (t.sub.clone(), 1i128)];
    let id = t.jobs.fund(&t.client, &pay, &t.terms(), &DAY, &REVIEW);
    t.jobs.deliver(&id);
    t.jobs.object(&id);
    t.wait(ARBITER_SECS);
    t.jobs.split(&id);
    let (client, lead, sub, locked) = t.money();
    assert_eq!((client + lead + sub, locked), (5000, 0));
}
