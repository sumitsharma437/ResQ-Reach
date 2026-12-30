import React, { lazy, Suspense, useCallback, useLayoutEffect, useRef, useState } from 'react';
import { Moon, Sun } from 'lucide-react';
import { Toaster } from './components/ui/sonner';
import { LanguageProvider } from './components/LanguageContext';
import { AuthProvider, useAuth } from './components/AuthContext';
import { Header } from './components/Header';
import { FirstAidPage } from './components/FirstAidPage';
import { ActionGuidePage } from './components/ActionGuidePage';
import { SignupPage } from './components/SignupPage';
import { LoginPage } from './components/LoginPage';
import { PreHomePage } from './components/PreHomePage';
import { GovernmentLoginPage } from './components/GovernmentLoginPage';
import { RescueCenterLoginPage } from './components/RescueCenterLoginPage';
import { RescueCenterDashboard } from './components/RescueCenterDashboard';
import { AddGuestPage } from './components/AddGuestPage';
import { GuestInfoPage } from './components/GuestInfoPage';
import { OfflineNotice } from './components/OfflineNotice';
import { ErrorBoundary } from './components/ErrorBoundary';
import { EmergencyRequestTracker } from './components/EmergencyRequestTracker';
import { EmergencyLocationShareViewer } from './components/EmergencyLocationShareViewer';
import { UserEmergencyRequestsPanel } from './components/UserEmergencyRequestsPanel';
import { ShelterRequestTracker } from './components/ShelterRequestTracker';
import { CitizenDashboard } from './components/CitizenDashboard';
import { CitizenEmergencyAssistance, CitizenFamilySafety, CitizenNotifications, CitizenOverview, CitizenShelter } from './components/CitizenPanels';
import { isCitizenPage, isPage, pageForRole, pagePath, readRoute, writePage, type Page } from './navigation';
import { useIsMobile } from './components/ui/use-mobile';

const LiveMapExplorer = lazy(() => import('./components/LiveMapExplorer').then((module) => ({ default: module.LiveMapExplorer })));
const PublicCampSearch = lazy(() => import('./components/PublicCampSearch').then((module) => ({ default: module.PublicCampSearch })));
const ProfileInfoPage = lazy(() => import('./components/ProfileInfoPage').then((module) => ({ default: module.ProfileInfoPage })));
const GovernmentDashboard = lazy(() => import('./components/GovernmentDashboard').then((module) => ({ default: module.GovernmentDashboard })));

const signInForRole = {
  citizen: 'login',
  government: 'government-login',
  'rescue-center': 'rescue-center-login',
} as const;

const scrollToPageTop = () => window.scrollTo({ top: 0, left: 0, behavior: 'instant' });

const AppContent = () => {
  const { isAuthenticated, isLoading, userRole, governmentLogin, rescueCenterLogin, logout } = useAuth();
  const [route, setRoute] = useState(readRoute);
  const [sideMenuOverride, setSideMenuOverride] = useState<boolean | null>(null);
  const isMobile = useIsMobile();
  const [theme, setTheme] = useState<'light' | 'dark'>(() =>
    localStorage.getItem('resq-reach-theme') === 'dark' ? 'dark' : 'light'
  );
  const nextScroll = useRef<'initial' | 'top' | null>('initial');
  const lastPath = useRef(window.location.pathname);
  const currentPage = pageForRole(route, isAuthenticated ? userRole : null);
  const sideMenuOpen = sideMenuOverride ?? (!isMobile && currentPage !== 'nearby-camps');
  const shelterDestination = isAuthenticated && userRole === 'citizen' ? 'nearby-camps' : 'public-camps';
  const citizenSection = 'requestId' in route
    ? route.page === 'shelter-tracking' ? 'my-shelter' : 'track-requests'
    : isPage(currentPage) && isCitizenPage(currentPage) ? currentPage : null;

  const toggleTheme = () => setTheme((current) => current === 'dark' ? 'light' : 'dark');

  React.useEffect(() => {
    document.documentElement.classList.toggle('dark', theme === 'dark');
    localStorage.setItem('resq-reach-theme', theme);
  }, [theme]);

  const navigate = useCallback((page: Page, replace = false) => {
    writePage(page, replace);
    lastPath.current = window.location.pathname;
    nextScroll.current = 'top';
    setSideMenuOverride(null);
    setRoute(readRoute());
  }, []);

  useLayoutEffect(() => {
    const previous = window.history.scrollRestoration;
    window.history.scrollRestoration = 'manual';
    const handlePageShow = (event: PageTransitionEvent) => {
      if (event.persisted) scrollToPageTop();
    };
    window.addEventListener('pageshow', handlePageShow);
    return () => {
      window.removeEventListener('pageshow', handlePageShow);
      window.history.scrollRestoration = previous;
    };
  }, []);

  React.useEffect(() => {
    const handlePopState = () => {
      const { pathname, hash } = window.location;
      const samePageAnchor = pathname === lastPath.current && Boolean(hash);
      lastPath.current = pathname;
      nextScroll.current = samePageAnchor ? null : 'top';
      setSideMenuOverride(null);
      setRoute(readRoute());
    };
    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, []);

  useLayoutEffect(() => {
    const scroll = nextScroll.current;
    nextScroll.current = null;
    if (!scroll) return;
    const homeAnchor = scroll === 'initial' && route.page === 'pre-home'
      ? document.getElementById(window.location.hash.slice(1))
      : null;
    if (homeAnchor) {
      homeAnchor.scrollIntoView({ behavior: 'instant', block: 'start' });
      return;
    }
    scrollToPageTop();
  }, [route]);

  React.useEffect(() => {
    if (!isLoading && route.page !== currentPage && isPage(currentPage)) navigate(currentPage, true);
  }, [currentPage, isLoading, navigate, route.page]);

  const handleNavigate = (page: string) => {
    if (isPage(page)) navigate(page);
  };

  const goBack = (fallback: Page) => {
    if (window.history.state?.resqBack) {
      window.history.back();
    } else {
      navigate(fallback, true);
    }
  };

  const handleGovernmentLogin = async (employeeId: string, password: string) => {
    if (!await governmentLogin(employeeId, password)) throw new Error('Login failed');
  };

  const handleRescueCenterLogin = async (centerId: string, password: string) => {
    if (!await rescueCenterLogin(centerId, password)) throw new Error('Login failed');
  };

  const handleLogout = async () => {
    try {
      await logout();
      navigate('pre-home', true);
    } catch (error) {
      console.error('Logout error:', error);
    }
  };

  const renderPage = () => {
    if ('requestId' in route) {
      const trackingProps = { requestId: route.requestId, onBack: () => goBack('pre-home') };
      if (isAuthenticated && userRole === 'citizen' && citizenSection) trackingProps.onBack = () => goBack(citizenSection);
      switch (route.page) {
        case 'request-tracking':
          return <EmergencyRequestTracker {...trackingProps} />;
        case 'shelter-tracking':
          return <ShelterRequestTracker {...trackingProps} />;
        case 'location-share':
          return <EmergencyLocationShareViewer {...trackingProps} />;
      }
    }

    // Pre-authentication pages
    switch (currentPage) {
      case 'pre-home':
        return (
          <PreHomePage
            onRoleSelect={(role) => navigate(signInForRole[role])}
            onOpenLogin={() => navigate('login')}
            onOpenFirstAid={() => navigate('public-first-aid')}
            nearbyShelterHref={pagePath(shelterDestination)}
            onFindNearbyShelter={() => navigate(shelterDestination)}
            theme={theme}
            onToggleTheme={toggleTheme}
          />
        );
      case 'public-camps':
        return <PublicCampSearch onBack={() => goBack('pre-home')} />;
      case 'nearby-camps':
        return <LiveMapExplorer embedded />;
      case 'manage-camps':
        return userRole === 'government'
          ? <GovernmentDashboard onLogout={handleLogout} theme={theme} onToggleTheme={toggleTheme} />
          : <LiveMapExplorer showManagement onBack={() => goBack('rescue-center-dashboard')} theme={theme} onToggleTheme={toggleTheme} />;
      case 'government-login':
        return (
          <GovernmentLoginPage
            onLogin={handleGovernmentLogin}
            onBack={() => goBack('pre-home')}
          />
        );
      case 'rescue-center-login':
        return (
          <RescueCenterLoginPage
            onLogin={handleRescueCenterLogin}
            onBack={() => goBack('pre-home')}
          />
        );
      case 'signup':
        return <SignupPage 
          onNavigateToLogin={() => navigate('login')}
          onSignupSuccess={() => navigate('dashboard', true)}
          onBack={() => goBack('pre-home')}
        />;
      case 'login':
        return <LoginPage 
          onNavigateToSignup={() => navigate('signup')}
          onBack={() => goBack('pre-home')}
        />;
      case 'public-first-aid':
        return <FirstAidPage onBack={() => goBack('pre-home')} />;
    }

    switch (currentPage) {
      // Government pages
      case 'government-dashboard':
        return <GovernmentDashboard onLogout={handleLogout} theme={theme} onToggleTheme={toggleTheme} />;
      
      // Rescue center pages
      case 'rescue-center-dashboard':
        return (
          <RescueCenterDashboard
            onNavigate={handleNavigate}
            onLogout={handleLogout}
            onManageCamps={() => navigate('manage-camps')}
          />
        );
      case 'add-guest':
        return <AddGuestPage onBack={() => goBack('rescue-center-dashboard')} />;
      case 'guest-info':
        return <GuestInfoPage onBack={() => goBack('rescue-center-dashboard')} onAddGuest={() => navigate('add-guest')} />;
      
      // Citizen pages
      case 'first-aid':
        return <FirstAidPage embedded onBack={() => goBack('emergency-assistance')} />;
      case 'action-guide':
        return <ActionGuidePage onBack={() => goBack('emergency-assistance')} />;
      case 'profile':
      case 'profile-info':
        return <ProfileInfoPage />;
      case 'emergency-assistance':
        return <CitizenEmergencyAssistance onNavigate={navigate} />;
      case 'my-shelter':
        return <CitizenShelter onDiscover={() => navigate('nearby-camps')} />;
      case 'track-requests':
        return <UserEmergencyRequestsPanel />;
      case 'family-safety':
        return <CitizenFamilySafety onTrack={() => navigate('track-requests')} />;
      case 'notifications':
        return <CitizenNotifications />;
      case 'dashboard':
      default:
        return <CitizenOverview onNavigate={navigate} />;
    }
  };

  const withinCitizenDashboard = isAuthenticated && userRole === 'citizen' && citizenSection;
  const awaitingSession = isLoading && !isAuthenticated && (['map', 'government-dashboard', 'manage-camps'].includes(route.page)
    || (isPage(route.page) && isCitizenPage(route.page)));
  const content = <Suspense fallback={<p className="request-loading" role="status">Loading…</p>}>
    {awaitingSession ? <p className="request-loading" role="status">Loading your session…</p> : renderPage()}
  </Suspense>;
  return (
    <div className={`app-shell ${theme === 'dark' ? 'app-dark' : ''}`}>
      {withinCitizenDashboard && (
        <Header
          onMenuToggle={() => setSideMenuOverride(!sideMenuOpen)}
          menuOpen={sideMenuOpen}
          onLogout={handleLogout}
          theme={theme}
          onToggleTheme={toggleTheme}
        />
      )}

      {!withinCitizenDashboard && currentPage !== 'pre-home' && currentPage !== 'manage-camps' && currentPage !== 'government-dashboard' && (
        <button
          type="button"
          className="app-theme-control"
          onClick={toggleTheme}
          aria-label={`Switch to ${theme === 'dark' ? 'light' : 'dark'} mode`}
          title={`Switch to ${theme === 'dark' ? 'light' : 'dark'} mode`}
        >
          {theme === 'dark' ? <Sun aria-hidden="true" /> : <Moon aria-hidden="true" />}
        </button>
      )}

      {withinCitizenDashboard ? (
        <CitizenDashboard page={withinCitizenDashboard} navigationOpen={sideMenuOpen} onNavigate={navigate}>{content}</CitizenDashboard>
      ) : content}

      {/* Offline Notice */}
      <OfflineNotice />

      {/* Toast Notifications */}
      <Toaster />
    </div>
  );
};

export default function App() {
  return (
    <ErrorBoundary>
      <AuthProvider>
        <LanguageProvider>
          <AppContent />
        </LanguageProvider>
      </AuthProvider>
    </ErrorBoundary>
  );
}
