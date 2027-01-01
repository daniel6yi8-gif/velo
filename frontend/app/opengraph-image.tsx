import { ImageResponse } from 'next/og';
export const alt = 'Velo: study pays';
export const size = { width: 1200, height: 630 };
export const contentType = 'image/png';
export default function Image() {
  return new ImageResponse(
    <div style={{ width: '100%', height: '100%', display: 'flex', flexDirection: 'column', justifyContent: 'space-between', background: '#10241C', color: '#fff', padding: 80 }}>
      <div style={{ display: 'flex', alignItems: 'center', fontSize: 44 }}><svg width="48" height="48" viewBox="0 0 32 32" style={{ marginRight: 16 }}><path d="M5 17l8 8L27 7" fill="none" stroke="#FFE45C" strokeWidth="5" /></svg>Velo</div>
      <div style={{ display: 'flex', fontSize: 168, lineHeight: 1, letterSpacing: -7 }}><span style={{ marginRight: 36 }}>Study</span><span style={{ background: '#FFE45C', color: '#10241C', padding: '0 20px 14px' }}>pays.</span></div>
      <div style={{ display: 'flex', fontSize: 34, color: '#bccbc3' }}>Scholarships locked before class, paid when students pass.</div>
    </div>, size);
}
