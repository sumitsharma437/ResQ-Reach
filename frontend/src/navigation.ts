const paths = {
  'pre-home': '/',
  map: '/map',
  'public-camps': '/nearby-shelters',
  'manage-camps': '/relief-camps/manage',
  login: '/login',
  signup: '/signup',
  'public-first-aid': '/first-aid',
  dashboard: '/dashboard',
  'nearby-camps': '/dashboard/nearby-camps',
  'emergency-assistance': '/dashboard/emergency-assistance',
  'my-shelter': '/dashboard/my-shelter',
  'track-requests': '/dashboard/track-requests',
  'family-safety': '/dashboard/family-safety',
  notifications: '/dashboard/notifications',
  'first-aid': '/dashboard/first-aid',
  'action-guide': '/dashboard/action-guide',
  profile: '/dashboard/profile',
  'profile-info': '/dashboard/profile/info',
  'government-login': '/government/login',
  'government-dashboard': '/government/dashboard',
  'rescue-center-login': '/rescue-center/login',
  'rescue-center-dashboard': '/rescue-center/dashboard',
  'add-guest': '/rescue-center/guests/new',
  'guest-info': '/rescue-center/guests',
} as const;

export type Page = keyof typeof paths;

const trackingPaths = {
  requests: 'request-tracking',
  'shelter-requests': 'shelter-tracking',
  'location-share': 'location-share',
} as const;

type TrackingPage = typeof trackingPaths[keyof typeof trackingPaths];

type Route = { page: Page } | { page: TrackingPage; requestId: string };

type Role = 'citizen' | 'government' | 'rescue-center';

const dashboardForRole: Record<Role, Page> = {
  citizen: 'dashboard',
  government: 'government-dashboard',
  'rescue-center': 'rescue-center-dashboard',
};

const signInPages = new Set<Page>(['login', 'signup', 'government-login', 'rescue-center-login']);
const publicPages = new Set<Page>(['pre-home', 'public-camps', 'public-first-aid']);
const rolePages: Record<Role, Set<Page>> = {
  citizen: new Set(['dashboard', 'nearby-camps', 'emergency-assistance', 'my-shelter', 'track-requests', 'family-safety', 'notifications', 'first-aid', 'action-guide', 'profile', 'profile-info']),
  government: new Set(['government-dashboard', 'manage-camps']),
  'rescue-center': new Set(['rescue-center-dashboard', 'manage-camps', 'add-guest', 'guest-info']),
};

export const isCitizenPage = (page: Page) => rolePages.citizen.has(page);
export const pagePath = (page: Page) => paths[page];

export function isPage(value: string): value is Page {
  return Object.prototype.hasOwnProperty.call(paths, value);
}

export function readRoute(pathname = window.location.pathname, hash = window.location.hash): Route {
  const pathnameWithoutTrailingSlash = pathname.replace(/\/+$/, '') || '/';
  if (pathnameWithoutTrailingSlash === '/' && hash === '#nearby-map') return { page: 'map' };
  const [prefix, id, extra] = pathnameWithoutTrailingSlash.slice(1).split('/');
  if (id && !extra && Object.prototype.hasOwnProperty.call(trackingPaths, prefix)) {
    try {
      return { page: trackingPaths[prefix as keyof typeof trackingPaths], requestId: decodeURIComponent(id) };
    } catch {
      return { page: 'pre-home' };
    }
  }

  const page = (Object.keys(paths) as Page[]).find((key) => paths[key] === pathnameWithoutTrailingSlash);
  return { page: page ?? 'pre-home' };
}

export function pageForRole(route: Route, role: Role | null): Route['page'] {
  if ('requestId' in route) return route.page;
  const { page } = route;
  if (page === 'map') return role === 'citizen' ? 'nearby-camps' : role ? 'manage-camps' : 'public-camps';
  if (page === 'public-camps' && role === 'citizen') return 'nearby-camps';
  if (publicPages.has(page)) return page;
  if (role) return rolePages[role].has(page) ? page : dashboardForRole[role];
  return signInPages.has(page) ? page : 'pre-home';
}

export function writePage(page: Page, replace: boolean) {
  const path = paths[page];
  if (window.location.pathname === path && !window.location.search && !window.location.hash) return;

  if (replace) {
    window.history.replaceState(window.history.state, '', path);
  } else {
    window.history.pushState({ resqBack: true }, '', path);
  }
}
