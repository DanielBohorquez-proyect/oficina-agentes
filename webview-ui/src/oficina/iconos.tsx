/** Iconos de trazo, todos con el mismo grosor. */
const TRAZOS = {
  mas: 'M12 5v14M5 12h14',
  cerrar: 'M6 6l12 12M18 6L6 18',
  enviar: 'M12 19V5M6 11l6-6 6 6',
  parar: 'M7 7h10v10H7z',
  micro: 'M12 3a3 3 0 0 0-3 3v5a3 3 0 0 0 6 0V6a3 3 0 0 0-3-3zM5 11a7 7 0 0 0 14 0M12 18v3',
  clip: 'M20 11l-8.5 8.5a5 5 0 0 1-7-7L13 4a3.3 3.3 0 0 1 4.7 4.7l-8.500 8.500a1.700 1.700 0 0 1-2.400-2.400L14.500 7',
  ajustes: 'M4 7h9M19 7h1M4 17h1M11 17h9M16 4.500v5M8 14.500v5',
  terminal: 'M4 5h16v14H4zM8 10l3 2.500L8 15M13 15h3',
  volver: 'M15 5l-7 7 7 7',
  abajo: 'M6 9l6 6 6-6',
  ok: 'M5 12.500l4.500 4.500L19 7',
  descansar: 'M20 14.500A8 8 0 1 1 9.500 4a6.500 6.500 0 0 0 10.500 10.500z',
  silencio: 'M4 9.500v5h3.500L12 18.500v-13L7.500 9.500zM16 9.500l5 5M21 9.500l-5 5',
  sonido:
    'M4 9.500v5h3.500L12 18.500v-13L7.500 9.500zM15.500 9a4 4 0 0 1 0 6M18 6.500a8 8 0 0 1 0 11',
} as const;

export function Icono({ de, size = 20 }: { de: keyof typeof TRAZOS; size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
    >
      <path d={TRAZOS[de]} />
    </svg>
  );
}
