import { useNarration } from '../training/narration'

export function CoachReply({ reply = '' }: { reply?: string }) {
  const speech = useNarration(reply)
  return <>
    <p role="status">{reply}</p>
    {reply && !reply.startsWith('Consultando') && <button type="button" className="row" onClick={speech.toggle}>
      {speech.reading ? 'Detener lectura' : 'Escuchar respuesta'}
    </button>}
    {speech.error && <p role="alert">No se pudo leer la respuesta. Comprueba la voz local en español.</p>}
  </>
}
