import { useEffect, useState } from 'react'
import { StyleSheet, View } from 'react-native'
import { placeOpenAt, type Closure, type OpeningHours, type PlaceOpenState } from '@place-map/shared'
import { TIME_ZONE } from '../config'
import { useI18n } from '../i18n'
import { radius, useTheme } from '../theme'
import { Text } from './text'

/**
 * The same placeOpenAt the web app uses, judged in the places' time zone rather
 * than the phone's, and re-checked every minute so a screen left open does not
 * keep saying "open" after closing time.
 */
function openState(hours: OpeningHours | null, closure: Closure | null | undefined): PlaceOpenState | null {
  try {
    return placeOpenAt({ opening_hours: hours, closure }, new Date(), TIME_ZONE)
  } catch {
    // placeOpenAt relies on Intl time-zone support. If an engine ever lacks it,
    // showing no badge is right; showing a wrong one, or crashing, is not.
    return null
  }
}

/** A soft chip, as on the website: green for open, rose for closed. */
export function OpenNow({
  hours,
  closure,
  compact = false,
}: {
  hours: OpeningHours | null
  /** Undefined on a copy saved before the API sent it. */
  closure: Closure | null | undefined
  compact?: boolean
}) {
  const theme = useTheme()
  const { text } = useI18n()
  const [state, setState] = useState(() => openState(hours, closure))

  useEffect(() => {
    setState(openState(hours, closure))
    const timer = setInterval(() => setState(openState(hours, closure)), 60_000)
    return () => clearInterval(timer)
  }, [hours, closure])

  if (!state) return null
  // The place's own screen says it in full, with the date: ClosedNotice.
  if (state.closure && !compact) return null
  const color = state.open ? theme.open : theme.closed
  const background = state.open ? theme.openSoft : theme.closedSoft

  return (
    <View style={[styles.chip, { backgroundColor: background }]}>
      <View style={[styles.dot, { backgroundColor: color }]} />
      <Text weight="bold" style={[styles.label, { color }]}>
        {state.closure ? text.closedForNow : state.open ? text.openNow : text.closedNow}
      </Text>
      {!compact && state.open && state.closesAt && (
        <Text weight="semibold" style={[styles.label, styles.detail, { color }]}>
          · {text.closesAt(state.closesAt)}
        </Text>
      )}
    </View>
  )
}

const styles = StyleSheet.create({
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: radius.pill,
  },
  dot: { width: 6, height: 6, borderRadius: 3 },
  label: { fontSize: 12 },
  detail: { opacity: 0.8 },
})
