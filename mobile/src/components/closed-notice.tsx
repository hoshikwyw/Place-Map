import { StyleSheet, View } from 'react-native'
import { activeClosure, closureDay, type Closure } from '@place-map/shared'
import { TIME_ZONE } from '../config'
import { useI18n } from '../i18n'
import { radius, useTheme } from '../theme'
import { Text } from './text'

/** "Temporarily closed · Reopens 18 Apr" and the editor's note, as on the website. */
export function ClosedNotice({ closure }: { closure: Closure | null | undefined }) {
  const theme = useTheme()
  const { locale, text } = useI18n()
  const now = new Date()
  const active = current(closure, now)
  if (!active) return null

  return (
    <View style={[styles.box, { backgroundColor: theme.closedSoft }]}>
      <Text weight="bold" style={[styles.title, { color: theme.closed }]}>
        {text.closedForNow}
        {active.reopens_on ? ` · ${text.reopens(closureDay(active.reopens_on, locale, now))}` : ''}
      </Text>
      {active.note && <Text style={styles.note}>{active.note}</Text>}
    </View>
  )
}

function current(closure: Closure | null | undefined, now: Date): Closure | null {
  try {
    return activeClosure(closure, now, TIME_ZONE)
  } catch {
    // No Intl time zones on this engine - see open-now.tsx. Here the phone's
    // own date is close enough: the alternative is hiding that it is closed.
    return activeClosure(closure, now, 'UTC')
  }
}

const styles = StyleSheet.create({
  box: { borderRadius: radius.md, paddingHorizontal: 14, paddingVertical: 12, gap: 4 },
  title: { fontSize: 15 },
  note: { fontSize: 15, lineHeight: 22 },
})
