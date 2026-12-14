import { Button } from '@/components/ui/button';

/** The "Load older" button of a paged list. */
export function LoadMore({
  list,
  label = 'Load older',
}: {
  list: { next: number | null; busy: boolean; more: () => void };
  label?: string;
}) {
  if (list.next === null) return null;
  return (
    <Button variant="outline" onClick={list.more} disabled={list.busy}>
      {label}
    </Button>
  );
}
