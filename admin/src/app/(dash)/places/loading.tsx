import { GridSkeleton } from '@/components/skeleton'

export default function Loading() {
  return <GridSkeleton title="Places" search cards={12} lines={3} />
}
