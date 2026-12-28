import { ImageResponse } from 'next/og';
export const alt = 'Velo: send a link, get paid in USDC';
export const size = { width: 1200, height: 630 };
export const contentType = 'image/png';
export default function Image() {
  return new ImageResponse(
    <div style={{ width: '100%', height: '100%', display: 'flex', flexDirection: 'column', justifyContent: 'space-between', background: '#0D0D0D', color: '#fff', padding: 80 }}>
      <div style={{ display: 'flex', fontSize: 40, color: '#E8593C' }}>Velo</div>
      <div style={{ display: 'flex', flexDirection: 'column', fontSize: 96, lineHeight: 1.05, letterSpacing: -3 }}><span>Send a link.</span><span>Get paid in USDC.</span></div>
      <div style={{ display: 'flex', fontSize: 32, color: '#b9b7ae' }}>Invoices and checkout on Stellar. Testnet preview.</div>
    </div>, size);
}
