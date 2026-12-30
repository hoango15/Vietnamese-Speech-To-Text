const levels = [18, 30, 54, 36, 66, 84, 48, 100, 67, 35, 51, 32, 20, 39, 64, 24, 13];

export function DepthWave() {
  return <div className="depth-wave" aria-hidden="true">
    {levels.map((level, index) => <i key={index}
      style={{ height: `${level}%` }} />)}
  </div>;
}
