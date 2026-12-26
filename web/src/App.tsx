import { useEffect } from 'react';
import { fetchRules } from '@/lib/api';
import { DataContext } from '@/lib/data';
import { useFetch, useVersion } from '@/lib/hooks';
import { Link, navigate, useLocation } from '@/lib/router';
import { cn } from '@/lib/utils';
import { AccountsView } from '@/views/AccountsView';
import { EventsView } from '@/views/EventsView';
import { MessagesView } from '@/views/MessagesView';
import { RulesView } from '@/views/RulesView';
import { SendersView } from '@/views/SendersView';

const NAV = [
  ['/', 'Messages'],
  ['/senders', 'Senders'],
  ['/rules', 'Rules'],
  ['/accounts', 'Accounts'],
  ['/events', 'Events'],
] as const;

const PAGES: Record<string, () => React.ReactNode> = {
  '/': () => <MessagesView />,
  '/senders': () => <SendersView />,
  '/rules': () => <RulesView />,
  '/accounts': () => <AccountsView />,
  '/events': () => <EventsView />,
};

export function App() {
  const { pathname, search } = useLocation();
  const version = useVersion();
  const { data, reload } = useFetch(fetchRules, 'rules', version);
  // The first version's log page lived at /log.
  const moved = pathname === '/log';
  useEffect(() => {
    if (moved) navigate(`/events${search}`, { replace: true });
  }, [moved, search]);
  const page = PAGES[pathname] ? pathname : '/';
  return (
    <DataContext value={{ version, rules: data ?? [], reloadRules: reload }}>
      <div className="mx-auto max-w-7xl px-4 pt-6 pb-24 sm:px-6 sm:pt-8">
        <header className="mb-8 flex flex-wrap items-baseline gap-x-8 gap-y-2 sm:mb-12">
          <Link href="/" className="font-semibold no-underline">
            email-sorter
          </Link>
          <nav className="flex flex-wrap gap-x-5 gap-y-2 text-sm">
            {NAV.map(([href, label]) => (
              <Link
                key={href}
                href={href}
                className={cn(page === href && 'font-semibold no-underline')}
              >
                {label}
              </Link>
            ))}
          </nav>
        </header>
        <main>{moved ? null : PAGES[page]?.()}</main>
      </div>
    </DataContext>
  );
}
