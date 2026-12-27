import { CharacterMugShot } from '../components/CharacterMugShot.js';
import type { Ficha } from './ficha.js';

export function Retrato({ ficha, size }: { ficha: Ficha; size: number }) {
  return (
    <span
      className="of-retrato"
      style={{ width: size, height: size, ['--tono' as string]: ficha.tono }}
      aria-hidden
    >
      <CharacterMugShot palette={ficha.palette} repeat={ficha.repeat} zoom={size > 60 ? 4 : 2} />
    </span>
  );
}
