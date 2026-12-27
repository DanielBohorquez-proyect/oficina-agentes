/** El Markdown que usan los agentes, sin HTML: títulos, listas, tablas, código y énfasis. */
import { Fragment, type ReactNode } from 'react';

const EN_LINEA =
  /(`[^`]+`|\*\*[^*]+\*\*|\*[^*\s][^*]*\*|\[[^\]]+\]\([^)\s]+\)|https?:\/\/[^\s)>\]]+)/g;

function enLinea(t: string): ReactNode[] {
  return t.split(EN_LINEA).map((p, i) => {
    if (i % 2 === 0) return p;
    if (p.startsWith('`')) return <code key={i}>{p.slice(1, -1)}</code>;
    if (p.startsWith('**')) return <strong key={i}>{enLinea(p.slice(2, -2))}</strong>;
    if (p.startsWith('*')) return <em key={i}>{p.slice(1, -1)}</em>;
    const m = /^\[([^\]]+)\]\(([^)]+)\)$/.exec(p);
    const url = m ? m[2] : p;
    // Solo enlaces web: una ruta de archivo no se abre desde aquí.
    if (!/^https?:\/\//.test(url)) return <code key={i}>{m ? m[1] : p}</code>;
    return (
      <a key={i} href={url} target="_blank" rel="noreferrer noopener">
        {m ? m[1] : p}
      </a>
    );
  });
}

const celdas = (l: string): string[] =>
  l
    .trim()
    .replace(/^\||\|$/g, '')
    .split('|')
    .map((x) => x.trim());

const LISTA = /^(\s*)([-*•]|\d+[.)])\s+(.*)$/;

export function Texto({ children }: { children: string }) {
  const lineas = children.split(/\r?\n/);
  const out: ReactNode[] = [];
  for (let i = 0; i < lineas.length;) {
    const l = lineas[i];
    const clave = out.length;
    if (l.startsWith('```')) {
      const cuerpo: string[] = [];
      for (i++; i < lineas.length && !lineas[i].startsWith('```'); i++) cuerpo.push(lineas[i]);
      i++;
      out.push(<pre key={clave}>{cuerpo.join('\n')}</pre>);
    } else if (!l.trim()) {
      i++;
    } else if (/^#{1,6}\s/.test(l)) {
      out.push(<h4 key={clave}>{enLinea(l.replace(/^#+\s*/, ''))}</h4>);
      i++;
    } else if (/^\s*(-{3,}|\*{3,})\s*$/.test(l)) {
      out.push(<hr key={clave} />);
      i++;
    } else if (l.includes('|') && /^\s*\|?[\s:|-]+\|[\s:|-]*$/.test(lineas[i + 1] ?? '')) {
      const cabeza = celdas(l);
      const filas: string[][] = [];
      for (i += 2; i < lineas.length && lineas[i].includes('|'); i++) filas.push(celdas(lineas[i]));
      out.push(
        <div key={clave} className="of-tabla">
          <table>
            <thead>
              <tr>
                {cabeza.map((x, j) => (
                  <th key={j}>{enLinea(x)}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {filas.map((f, j) => (
                <tr key={j}>
                  {f.map((x, k) => (
                    <td key={k}>{enLinea(x)}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>,
      );
    } else if (LISTA.test(l)) {
      const items: Array<{ nivel: number; marca: string; texto: string }> = [];
      for (; i < lineas.length; i++) {
        const m = LISTA.exec(lineas[i]);
        if (m) items.push({ nivel: Math.min(3, m[1].length >> 1), marca: m[2], texto: m[3] });
        else if (/^\s+\S/.test(lineas[i])) items[items.length - 1].texto += ` ${lineas[i].trim()}`;
        else break;
      }
      out.push(
        <ul key={clave}>
          {items.map((x, j) => (
            <li key={j} style={{ marginLeft: x.nivel * 16 }}>
              <span aria-hidden>{/\d/.test(x.marca) ? x.marca : '•'}</span>
              <div>{enLinea(x.texto)}</div>
            </li>
          ))}
        </ul>,
      );
    } else {
      const parrafo: string[] = [];
      for (
        ;
        i < lineas.length &&
        lineas[i].trim() &&
        !/^(```|#{1,6}\s)/.test(lineas[i]) &&
        !LISTA.test(lineas[i]);
        i++
      )
        parrafo.push(lineas[i].replace(/^>\s?/, ''));
      out.push(
        <p key={clave}>
          {parrafo.map((x, j) => (
            <Fragment key={j}>
              {j > 0 && <br />}
              {enLinea(x)}
            </Fragment>
          ))}
        </p>,
      );
    }
  }
  return <div className="of-texto">{out}</div>;
}
