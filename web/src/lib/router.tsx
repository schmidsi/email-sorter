import {
  useSyncExternalStore,
  type ComponentProps,
  type MouseEvent,
} from 'react';

const subscribe = (notify: () => void) => {
  addEventListener('popstate', notify);
  addEventListener('navigate', notify);
  return () => {
    removeEventListener('popstate', notify);
    removeEventListener('navigate', notify);
  };
};

/** The current path and query ("?rule=r1"), re-read on every navigation. */
export function useLocation(): { pathname: string; search: string } {
  const href = useSyncExternalStore(
    subscribe,
    () => location.pathname + location.search,
  );
  const { pathname, search } = new URL(href, location.origin);
  return { pathname, search };
}

export function navigate(href: string, { replace = false } = {}): void {
  history[replace ? 'replaceState' : 'pushState'](null, '', href);
  dispatchEvent(new Event('navigate'));
}

/** A link that navigates without a page load (plain clicks only). */
export function Link({ href, onClick, ...props }: ComponentProps<'a'>) {
  const go = (event: MouseEvent<HTMLAnchorElement>) => {
    onClick?.(event);
    if (
      event.defaultPrevented ||
      event.button !== 0 ||
      event.metaKey ||
      event.ctrlKey ||
      event.shiftKey ||
      event.altKey
    )
      return;
    event.preventDefault();
    navigate(href ?? '/');
  };
  return <a href={href} onClick={go} {...props} />;
}
