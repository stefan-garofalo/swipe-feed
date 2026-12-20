// The home-screen icon: three stacked cards with a check, drawn with ImageResponse.
export function AppIcon({ size }: { size: number }) {
  const u = size / 180;
  const card = (top: number, left: number, w: number, h: number, bg: string, extra = {}) => (
    <div style={{ position: 'absolute', top: top * u, left: left * u, width: w * u, height: h * u, borderRadius: 18 * u, background: bg, display: 'flex', ...extra }} />
  );
  return (
    <div style={{ width: '100%', height: '100%', background: '#0a0a0a', display: 'flex', position: 'relative' }}>
      {card(44, 52, 76, 100, '#2a2a2a')}
      {card(38, 46, 88, 108, '#3a3a3a')}
      {card(30, 40, 100, 120, '#f5f5f5')}
      <div style={{ position: 'absolute', top: 72 * u, left: 66 * u, width: 48 * u, height: 26 * u, borderLeft: `${10 * u}px solid #22c55e`, borderBottom: `${10 * u}px solid #22c55e`, transform: 'rotate(-45deg)', display: 'flex' }} />
    </div>
  );
}
