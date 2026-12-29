import WeatherIcon from '@/components/WeatherIcon'
import type { Advice, AdviceKind, Sky } from '@/data/weather'

type Tone = 'wet' | 'cold' | 'warm'

const LOOK: Record<AdviceKind, { sky: Sky; tone: Tone }> = {
  rain: { sky: 'rain', tone: 'wet' },
  snow: { sky: 'snow', tone: 'wet' },
  freeze: { sky: 'snow', tone: 'cold' },
  cold: { sky: 'snow', tone: 'cold' },
  wind: { sky: 'cloudy', tone: 'cold' },
  colder: { sky: 'cloudy', tone: 'cold' },
  heat: { sky: 'clear', tone: 'warm' },
  warmer: { sky: 'clear', tone: 'warm' },
  sun: { sky: 'clear', tone: 'warm' },
}

export default function WeatherAdvice({ advice }: { advice: Advice[] }) {
  if (advice.length === 0) return null
  return (
    <ul className="advice">
      {advice.map((item) => (
        <li key={item.kind} className={`advice__item advice__item--${LOOK[item.kind].tone}`}>
          <WeatherIcon sky={LOOK[item.kind].sky} />
          {item.text}
        </li>
      ))}
    </ul>
  )
}
