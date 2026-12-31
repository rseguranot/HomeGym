/** La agenda y los avisos conservan HH:mm para comparar horas locales. */
export function displayTime(time: string) {
  const [hour, minute] = time.split(':')
  return (Number(hour) % 12 || 12) + ':' + minute + (Number(hour) < 12 ? ' AM' : ' PM')
}
