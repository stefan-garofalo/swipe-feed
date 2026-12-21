// The home-screen icon: three stacked cards with a check, drawn with ImageResponse.
export const AppIcon = ({ size }: { size: number }) => {
  const u = size / 180;
  const card = (top: number, left: number, w: number, h: number, bg: string, extra = {}) => (
    <div
      style={{
        background: bg,
        borderRadius: 18 * u,
        display: "flex",
        height: h * u,
        left: left * u,
        position: "absolute",
        top: top * u,
        width: w * u,
        ...extra,
      }}
    />
  );
  return (
    <div
      style={{
        background: "#0a0a0a",
        display: "flex",
        height: "100%",
        position: "relative",
        width: "100%",
      }}
    >
      {card(44, 52, 76, 100, "#2a2a2a")}
      {card(38, 46, 88, 108, "#3a3a3a")}
      {card(30, 40, 100, 120, "#f5f5f5")}
      <div
        style={{
          borderBottom: `${10 * u}px solid #22c55e`,
          borderLeft: `${10 * u}px solid #22c55e`,
          display: "flex",
          height: 26 * u,
          left: 66 * u,
          position: "absolute",
          top: 72 * u,
          transform: "rotate(-45deg)",
          width: 48 * u,
        }}
      />
    </div>
  );
};
