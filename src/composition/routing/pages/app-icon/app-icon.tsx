// The home-screen icon: three stacked cards with a check, drawn with ImageResponse (inline styles only).
import { ImageResponse } from "next/og";

interface Box {
  readonly background: string;
  readonly height: number;
  readonly left: number;
  readonly top: number;
  readonly width: number;
}

const AppIcon = ({ size }: { readonly size: number }) => {
  const unit = size / 180;
  const card = ({ background, height, left, top, width }: Box) => (
    <div
      style={{
        background,
        borderRadius: 18 * unit,
        display: "flex",
        height: height * unit,
        left: left * unit,
        position: "absolute",
        top: top * unit,
        width: width * unit,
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
      {card({ background: "#2a2a2a", height: 100, left: 52, top: 44, width: 76 })}
      {card({ background: "#3a3a3a", height: 108, left: 46, top: 38, width: 88 })}
      {card({ background: "#f5f5f5", height: 120, left: 40, top: 30, width: 100 })}
      <div
        style={{
          borderBottom: `${10 * unit}px solid #22c55e`,
          borderLeft: `${10 * unit}px solid #22c55e`,
          display: "flex",
          height: 26 * unit,
          left: 66 * unit,
          position: "absolute",
          top: 72 * unit,
          transform: "rotate(-45deg)",
          width: 48 * unit,
        }}
      />
    </div>
  );
};

/** The icon as a square PNG of `size` pixels. */
export const appIconImage = (size: number) =>
  new ImageResponse(<AppIcon size={size} />, { height: size, width: size });
