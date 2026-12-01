import { useQuery } from '@tanstack/react-query'
import { Image } from 'expo-image'
import { Stack, useLocalSearchParams } from 'expo-router'
import { FlatList, Linking, Pressable, RefreshControl, StyleSheet, View } from 'react-native'
import { fetchBrand } from '../../src/api'
import { PlaceRow } from '../../src/components/place-row'
import { ErrorState, Loading, StaleNotice } from '../../src/components/states'
import { Text } from '../../src/components/text'
import { useI18n } from '../../src/i18n'
import { radius, useTheme } from '../../src/theme'

/**
 * A brand: the business behind several places, and every live branch of it -
 * the same page as the website's /b/{slug}. The branches are the screen; the
 * brand's name, description and website sit above them as the header.
 */
export default function BrandScreen() {
  // `name` rides along from the tap, so the title is right before the request.
  const { slug, name } = useLocalSearchParams<{ slug: string; name?: string }>()
  const theme = useTheme()
  const { locale, text } = useI18n()

  const query = useQuery({
    // The locale is part of the key, as everywhere: never a cached list in the
    // other language.
    queryKey: ['brand', slug, locale],
    queryFn: () => fetchBrand(locale, slug),
  })

  const title = query.data?.name ?? name ?? ''

  if (query.isPending) {
    return (
      <>
        <Stack.Screen options={{ title }} />
        <Loading />
      </>
    )
  }

  if (query.isError && !query.data) {
    return (
      <>
        <Stack.Screen options={{ title }} />
        <ErrorState error={query.error} onRetry={() => query.refetch()} />
      </>
    )
  }

  const brand = query.data

  return (
    <>
      <Stack.Screen options={{ title }} />
      <FlatList
        data={brand.branches}
        keyExtractor={(branch) => String(branch.id)}
        renderItem={({ item }) => <PlaceRow place={item} />}
        contentInsetAdjustmentBehavior="automatic"
        contentContainerStyle={{ paddingBottom: 32 }}
        style={{ backgroundColor: theme.background }}
        refreshControl={
          <RefreshControl refreshing={query.isRefetching} onRefresh={() => query.refetch()} tintColor={theme.accent} />
        }
        ListHeaderComponent={
          <View style={styles.header}>
            {query.isError && <StaleNotice />}
            <View style={styles.titleRow}>
              {brand.logo && (
                <Image
                  source={brand.logo}
                  style={[styles.logo, { backgroundColor: theme.tintSoft, borderColor: theme.border }]}
                  contentFit="cover"
                  cachePolicy="memory-disk"
                />
              )}
              <View style={styles.titleText}>
                <Text weight="display" style={styles.name}>
                  {brand.name}
                </Text>
                <Text weight="semibold" tone="accent">
                  {text.locations(brand.branch_count)}
                </Text>
              </View>
            </View>

            {brand.description && <Text style={styles.description}>{brand.description}</Text>}

            {brand.website && (
              <Pressable
                accessibilityRole="link"
                onPress={() => Linking.openURL(brand.website!)}
                style={({ pressed }) => [
                  styles.website,
                  { backgroundColor: theme.surface, borderColor: theme.border, opacity: pressed ? 0.7 : 1 },
                ]}
              >
                <Text weight="semibold">{brand.website.replace(/^https?:\/\//, '').replace(/\/$/, '')}</Text>
              </Pressable>
            )}
          </View>
        }
      />
    </>
  )
}

const styles = StyleSheet.create({
  header: { paddingHorizontal: 16, paddingTop: 8, gap: 12 },
  titleRow: { flexDirection: 'row', alignItems: 'center', gap: 14 },
  logo: { width: 64, height: 64, borderRadius: radius.lg, borderWidth: StyleSheet.hairlineWidth },
  titleText: { flex: 1, gap: 2 },
  name: { fontSize: 30, lineHeight: 36 },
  description: { fontSize: 16, lineHeight: 24 },
  website: {
    alignSelf: 'flex-start',
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderRadius: radius.md,
    borderWidth: StyleSheet.hairlineWidth,
  },
})
