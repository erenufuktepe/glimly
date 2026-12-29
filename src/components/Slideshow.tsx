import { useEffect, useState } from 'react'
import { isPortrait, PhotoDeck, type Photo } from '@/data/photos'
import type { SunPhase } from '@/lib/sun'

const SLIDE_MS = 30_000

function preload(photo: Photo | null) {
  if (photo) new Image().src = photo.src
}

function SlideView({ photo, blurred }: { photo: Photo; blurred: boolean }) {
  const portrait = isPortrait(photo)
  return (
    <div className="slide">
      {portrait && !blurred && <img className="slide__fill" src={photo.src} alt="" aria-hidden="true" />}
      <img className={portrait && !blurred ? 'slide__contain' : 'slide__cover'} src={photo.src} alt="" />
    </div>
  )
}

interface Props {
  photos: Photo[]
  blurred?: boolean
  /** Washes the photos in the colour of the light outside. */
  sun?: SunPhase
}

function SunTint({ sun }: { sun?: SunPhase }) {
  return <div className={`sun-tint sun-tint--${sun ?? 'day'}`} />
}

interface Frame {
  current: Photo | null
  previous: Photo | null
  count: number
}

function Deck({ photos, blurred, sun }: Props) {
  const [deck] = useState(() => new PhotoDeck(photos))
  const [frame, setFrame] = useState<Frame>(() => ({ current: deck.next(), previous: null, count: 0 }))

  useEffect(() => {
    if (deck.size < 2) return
    let upcoming = deck.next()
    preload(upcoming)
    const timer = setInterval(() => {
      const shown = upcoming
      upcoming = deck.next()
      preload(upcoming)
      setFrame((last) => ({ current: shown, previous: last.current, count: last.count + 1 }))
    }, SLIDE_MS)
    return () => clearInterval(timer)
  }, [deck])

  return (
    <div className={`slideshow ${blurred ? 'slideshow--blurred' : ''}`} aria-hidden="true">
      {frame.previous && (
        <div className="slideshow__layer" key={`prev-${frame.count}`}>
          <SlideView photo={frame.previous} blurred={!!blurred} />
        </div>
      )}
      {frame.current && (
        <div className="slideshow__layer slideshow__layer--enter" key={`cur-${frame.count}`}>
          <SlideView photo={frame.current} blurred={!!blurred} />
        </div>
      )}
      <SunTint sun={sun} />
    </div>
  )
}

// Remounts the deck when the set of photos changes, so new photos join a fresh shuffle.
export default function Slideshow({ photos, blurred, sun }: Props) {
  if (photos.length === 0)
    return (
      <div className="slideshow slideshow--empty" aria-hidden="true">
        <SunTint sun={sun} />
      </div>
    )
  const signature = photos.map((photo) => photo.id).join('|')
  return <Deck key={signature} photos={photos} blurred={blurred} sun={sun} />
}
