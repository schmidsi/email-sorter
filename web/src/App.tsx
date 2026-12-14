import { Link, useLocation } from '@/lib/router';
import { cn } from '@/lib/utils';
import { LogView } from '@/views/LogView';
import { RulesView } from '@/views/RulesView';

const NAV = [
  ['/log', 'Log'],
  ['/rules', 'Rules'],
] as const;

export function App() {
  const { pathname, search } = useLocation();
  const page = pathname.startsWith('/rules') ? '/rules' : '/log';
  return (
    <div className="mx-auto max-w-7xl px-6 pt-8 pb-24">
      <header className="mb-12 flex items-baseline gap-8">
        <Link href="/log" className="font-semibold no-underline">
          email-sorter
        </Link>
        <nav className="flex gap-5 text-sm">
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
      <main>
        {page === '/rules' ? (
          <RulesView search={search} />
        ) : (
          <LogView search={search} />
        )}
      </main>
    </div>
  );
}
