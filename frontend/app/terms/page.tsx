import { Legal } from '../../lib/ui';
export const metadata = { title: 'Terms (draft)' };
export default function Terms() {
  return (
    <Legal title="Terms of use">
      <h2>What this is</h2>
      <p>Velo is a preview of an invoicing and checkout service. It runs only on Stellar’s test network. Test USDC has no monetary value and can’t be exchanged for money.</p>
      <h2>Using it</h2>
      <ul>
        <li>Use test assets only. Never send real funds to an address shown in this preview.</li>
        <li>Keep your password and API keys private. You are responsible for what is done with them.</li>
        <li>Don’t use the preview to break the law, mislead payers, or disrupt the service for others.</li>
      </ul>
      <h2>How payments behave</h2>
      <ul>
        <li>The payer pays a fee on top of the invoice amount. It is shown at checkout.</li>
        <li>Payments go to an account Velo controls, and your balance is paid out daily to the address you set.</li>
        <li>Stellar transactions can’t be reversed. Overpayments and duplicate payments are recorded but not refunded automatically.</li>
      </ul>
      <h2>No guarantees</h2>
      <p>The preview is provided as is. It may be unavailable, change, or lose data at any time, and accounts may be suspended for misuse. Don’t rely on it for real business.</p>
    </Legal>
  );
}
