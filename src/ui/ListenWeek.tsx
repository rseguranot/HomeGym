import { Volume2, Square } from 'lucide-react'
import { useNarration } from '../training/narration'

export function ListenWeek({ text }: { text: string }) {
  const { reading, error, toggle } = useNarration(text)
  return <>
    <button className="row" type="button" onClick={toggle}>
      {reading ? <Square size={17} /> : <Volume2 size={17} />}
      {reading ? 'Detener lectura' : 'Escuchar resumen'}
    </button>
    {error && <p role="status">No se pudo leer el resumen. Verifica que tengas una voz local en español disponible o léelo aquí.</p>}
  </>
}
