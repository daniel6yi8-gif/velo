import { Legal } from '../../lib/ui';
export const metadata = { title: 'Privacy (draft)' };
export default function Privacy() {
  return (
    <Legal title="Privacy notice">
      <h2>Awards</h2>
      <p>The names, goal and description on an award travel inside its link, in the part browsers don’t send to a server, so Velo doesn’t store them. Anyone you give the link to can read them. Use first names or initials, and never include grades or anything about someone’s health or finances.</p>
      <p>The sponsor’s, teacher’s and students’ Stellar addresses, the amounts, and a fingerprint of the link are public on Stellar and can’t be deleted.</p>
      <h2>What Velo stores for fee accounts</h2>
      <ul>
        <li><strong>Your account:</strong> email, school name, payout address, and a one-way hash of your password.</li>
        <li><strong>Your invoices:</strong> amounts, descriptions, status, and payouts. Anyone with a payment link can see your school name and that invoice’s description and amount.</li>
        <li><strong>Payments:</strong> the payer’s Stellar address, amount, and transaction hash.</li>
        <li><strong>Integrations:</strong> hashes of API keys, webhook addresses, encrypted webhook secrets, and delivery results.</li>
      </ul>
      <p>Your IP address is used to limit repeated requests.</p>
      <h2>What is public anyway</h2>
      <p>Payments and payouts are transactions on a public ledger. Addresses, amounts, and memos on Stellar can be seen by anyone and can’t be deleted.</p>
      <h2>Cookies</h2>
      <p>One cookie, <code>velo_session</code>, keeps you logged in. There are no advertising or analytics cookies.</p>
      <h2>Who else receives data</h2>
      <p>The providers that host Velo and send its email, the Stellar network, and any webhook address you add. When you pay with Freighter, your browser sends the signed transaction directly to a public Stellar server.</p>
      <h2>Still to be settled</h2>
      <p>Retention periods, a contact address, and how to request deletion will be added before Velo handles real money. Until then, please don’t put student names or other personal information in invoice descriptions.</p>
    </Legal>
  );
}
