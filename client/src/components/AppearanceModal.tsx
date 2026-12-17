import { useState } from 'react';
import { ACCENTS, applyAppearance, BACKGROUNDS, DEFAULTS, loadAppearance, type Appearance } from '../lib/appearance';
import { Modal } from './ui';

function Choice({ selected, onClick, children }: { selected: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button type="button" aria-pressed={selected} onClick={onClick}
      className={`flex items-center gap-2 rounded-lg border px-3 py-1.5 text-sm ${selected ? 'border-accent bg-raised font-semibold' : 'border-line'}`}>
      {children}
    </button>
  );
}
const Swatch = ({ color }: { color: string }) => <span aria-hidden className="h-4 w-4 rounded-full border border-line" style={{ background: color }} />;

/** Changes preview instantly and are remembered in this browser. */
export default function AppearanceModal({ close }: { close: () => void }) {
  const [a, setA] = useState(loadAppearance);
  const update = (patch: Partial<Appearance>) => {
    const next = { ...a, ...patch };
    applyAppearance(next);
    setA(next);
  };
  const group = 'flex flex-wrap gap-2';

  return (
    <Modal title="Appearance" onClose={close}>
      <div><span className="label">Mode</span><div className={group}>
        {(['dark', 'light'] as const).map((mode) => <Choice key={mode} selected={a.mode === mode} onClick={() => update({ mode })}><span className="capitalize">{mode}</span></Choice>)}
      </div></div>
      <div><span className="label">Background</span><div className={group}>
        {BACKGROUNDS.map(({ name, background, saturation }) => (
          <Choice key={name} selected={a.background === background && a.saturation === saturation} onClick={() => update({ background, saturation })}>
            <Swatch color={`hsl(${background} ${saturation}% 35%)`} />{name}
          </Choice>
        ))}
      </div></div>
      <label className="block"><span className="label">Custom background color</span>
        <input type="range" min={0} max={359} value={a.background} className="hue-slider w-full"
          onChange={(e) => update({ background: Number(e.target.value), saturation: Math.max(a.saturation, 30) })} />
      </label>
      <label className="block"><span className="label">Color strength</span>
        <input type="range" min={0} max={60} value={a.saturation} className="w-full accent-(--accent)" onChange={(e) => update({ saturation: Number(e.target.value) })} />
      </label>
      <div><span className="label">Accent color</span><div className={group}>
        {ACCENTS.map(({ name, hue }) => <Choice key={name} selected={a.accent === hue} onClick={() => update({ accent: hue })}><Swatch color={`hsl(${hue} 75% 50%)`} />{name}</Choice>)}
      </div></div>
      <div><span className="label">Text size</span><div className={group}>
        {([[14, 'Small'], [16, 'Medium'], [18, 'Large']] as const).map(([textSize, label]) => <Choice key={textSize} selected={a.textSize === textSize} onClick={() => update({ textSize })}>{label}</Choice>)}
      </div></div>
      <div><span className="label">Message spacing</span><div className={group}>
        {(['cozy', 'compact'] as const).map((density) => <Choice key={density} selected={a.density === density} onClick={() => update({ density })}><span className="capitalize">{density}</span></Choice>)}
      </div></div>
      <button type="button" className="btn-ghost border border-line" onClick={() => update(DEFAULTS)}>Reset to default</button>
    </Modal>
  );
}
