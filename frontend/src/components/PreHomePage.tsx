import React, { useEffect, useState } from 'react';
import { motion, useReducedMotion } from 'motion/react';
import {
  AlertTriangle,
  ArrowRight,
  BookOpen,
  Building2,
  ChevronDown,
  ExternalLink,
  HeartPulse,
  LayoutDashboard,
  MapPin,
  Menu,
  Moon,
  PhoneCall,
  Sun,
  UsersRound,
  X,
} from 'lucide-react';
import { AssistanceDialog } from './EmergencyRequestLauncher';

type Theme = 'light' | 'dark';
const HOME_HEADLINE = "Need Help? We're Here for You.";

const AnimatedHomeHeadline: React.FC = () => {
  const shouldReduceMotion = useReducedMotion() ?? false;
  const [visibleText, setVisibleText] = useState(shouldReduceMotion ? HOME_HEADLINE : '');

  useEffect(() => {
    if (shouldReduceMotion) {
      setVisibleText(HOME_HEADLINE);
      return;
    }

    let position = 0;
    let deleting = false;
    let timeout: ReturnType<typeof setTimeout>;

    const typeNextCharacter = () => {
      if (!deleting) {
        position += 1;
        setVisibleText(HOME_HEADLINE.slice(0, position));
        if (position === HOME_HEADLINE.length) {
          deleting = true;
          timeout = setTimeout(typeNextCharacter, 1600);
          return;
        }
        timeout = setTimeout(typeNextCharacter, 70);
        return;
      }

      position -= 1;
      setVisibleText(HOME_HEADLINE.slice(0, position));
      if (position === 0) {
        deleting = false;
        timeout = setTimeout(typeNextCharacter, 450);
        return;
      }
      timeout = setTimeout(typeNextCharacter, 32);
    };

    timeout = setTimeout(typeNextCharacter, 180);
    return () => clearTimeout(timeout);
  }, [shouldReduceMotion]);

  return (
    <h1 id="home-title" aria-label={HOME_HEADLINE}>
      <span className="home-headline-measure" aria-hidden="true">{HOME_HEADLINE}</span>
      <span className="home-headline-typed" aria-hidden="true">{visibleText}</span>
    </h1>
  );
};

interface PreHomePageProps {
  onRoleSelect: (role: 'government' | 'rescue-center' | 'citizen') => void;
  onOpenLogin: () => void;
  onOpenFirstAid: () => void;
  nearbyShelterHref: string;
  onFindNearbyShelter: () => void;
  theme: Theme;
  onToggleTheme: () => void;
}

export const PreHomePage: React.FC<PreHomePageProps> = ({
  onRoleSelect,
  onOpenLogin,
  onOpenFirstAid,
  nearbyShelterHref,
  onFindNearbyShelter,
  theme,
  onToggleTheme,
}) => {
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [sosOpen, setSosOpen] = useState(false);
  const shouldReduceMotion = useReducedMotion() ?? false;

  const revealProps = (delay = 0) => shouldReduceMotion ? {} : ({
    initial: { opacity: 0, y: 14 },
    whileInView: { opacity: 1, y: 0 },
    viewport: { once: true, amount: 0.15 },
    transition: { duration: 0.4, delay, ease: 'easeOut' as const },
  });

  const serviceCardProps = (delay = 0) => shouldReduceMotion ? {} : ({
    ...revealProps(delay),
    initial: { y: 10 },
    whileHover: { y: -3, transition: { duration: 0.18, delay: 0 } },
  });

  const closeMobileMenu = () => setMobileMenuOpen(false);

  const openNearbyShelter = (event: React.MouseEvent<HTMLAnchorElement>) => {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return;
    event.preventDefault();
    onFindNearbyShelter();
  };

  return (
    <div className="emergency-home" id="top">
      <a className="home-skip-link" href="#main-content">Skip to emergency assistance</a>

      <header className="home-header">
        <div className="home-container home-nav">
          <a className="home-brand" href="#top" onClick={closeMobileMenu} aria-label="ResQ-Reach home">
            <span className="home-brand-mark"><img src={`${import.meta.env.BASE_URL}resq-logo.svg`} alt="" width="35" height="35" /></span>
            <span>ResQ<span>-Reach</span></span>
          </a>

          <button
            type="button"
            className="home-menu-toggle"
            onClick={() => setMobileMenuOpen((open) => !open)}
            aria-label={mobileMenuOpen ? 'Close navigation menu' : 'Open navigation menu'}
            aria-expanded={mobileMenuOpen}
            aria-controls="home-navigation"
          >
            {mobileMenuOpen ? <X aria-hidden="true" /> : <Menu aria-hidden="true" />}
          </button>

          <nav
            id="home-navigation"
            className={`home-navigation${mobileMenuOpen ? ' is-open' : ''}`}
            aria-label="Main navigation"
          >
            <a href="#helplines" onClick={closeMobileMenu}>Helplines</a>
            <button type="button" className="home-theme-toggle" onClick={onToggleTheme}
              aria-label={`Switch to ${theme === 'dark' ? 'light' : 'dark'} mode`}
              aria-pressed={theme === 'dark'}>
              {theme === 'dark' ? <Sun aria-hidden="true" /> : <Moon aria-hidden="true" />}
            </button>
            <button type="button" className="home-sign-in" onClick={() => { closeMobileMenu(); onOpenLogin(); }}>
              Sign in
            </button>
          </nav>
        </div>
      </header>

      <main id="main-content">
        <section className="home-hero" aria-labelledby="home-title">
          <div className="home-container home-hero-layout">
            <motion.div
              className="home-hero-content"
              initial={shouldReduceMotion ? false : { opacity: 0, y: 12 }}
              animate={{ opacity: 1, y: 0 }}
              transition={shouldReduceMotion ? { duration: 0 } : { duration: 0.45, ease: 'easeOut' }}
            >
              <p className="home-section-label home-section-label-with-icon">
                <img src={`${import.meta.env.BASE_URL}emergency-siren.svg`} alt="" width="20" height="25" />
                Emergency support
              </p>
              <AnimatedHomeHeadline />
              <p className="home-hero-copy">
                Call for emergency help, check nearby shelter information, or get practical first-aid guidance.
              </p>
              <p className="home-sos-notice">
                <AlertTriangle aria-hidden="true" />
                A ResQ-Reach request does not contact official emergency services.
              </p>
              <div className="home-primary-actions" aria-label="Emergency actions">
                <motion.button
                  type="button"
                  className="home-action home-action-sos"
                  onClick={() => setSosOpen(true)}
                  whileHover={shouldReduceMotion ? undefined : { y: -2 }}
                  whileTap={shouldReduceMotion ? undefined : { scale: 0.99 }}
                >
                  <AlertTriangle aria-hidden="true" />
                  <span>Request Emergency Help</span>
                  <small>Send a platform assistance request</small>
                </motion.button>
                <motion.a
                  className="home-action home-action-map"
                  href={nearbyShelterHref}
                  onClick={openNearbyShelter}
                  whileHover={shouldReduceMotion ? undefined : { y: -2 }}
                  whileTap={shouldReduceMotion ? undefined : { scale: 0.99 }}
                >
                  <MapPin aria-hidden="true" />
                  <span>Find Nearby Shelter</span>
                  <small>Location is optional</small>
                </motion.a>
                <motion.a
                  className="home-action home-action-lines"
                  href="#helplines"
                  whileHover={shouldReduceMotion ? undefined : { y: -2 }}
                  whileTap={shouldReduceMotion ? undefined : { scale: 0.99 }}
                >
                  <PhoneCall aria-hidden="true" />
                  <span>Emergency Helplines</span>
                  <small>Call official services</small>
                </motion.a>
              </div>
              <p className="home-call-note">
                For immediate danger, call your official local emergency number directly.
              </p>
            </motion.div>
            <motion.aside
              className="home-dashboard-aside"
              aria-labelledby="dashboard-panel-title"
              initial={shouldReduceMotion ? false : { opacity: 0, x: 12 }}
              animate={{ opacity: 1, x: 0 }}
              transition={shouldReduceMotion ? { duration: 0 } : { duration: 0.45, delay: 0.08, ease: 'easeOut' }}
            >
              <div className="home-dashboard-aside-heading">
                <p className="home-section-label">PORTAL ACCESS</p>
                <h2 id="dashboard-panel-title">Choose your dashboard</h2>
                <p>Choose your role to sign in securely.</p>
              </div>
              <div className="home-dashboard-list">
                <motion.button
                  type="button"
                  className="home-dashboard-card"
                  onClick={() => onRoleSelect('citizen')}
                  {...revealProps(0)}
                  whileHover={shouldReduceMotion ? undefined : { x: 3 }}
                >
                  <span className="home-dashboard-icon"><UsersRound aria-hidden="true" /></span>
                  <span className="home-dashboard-copy">
                    <strong>Citizen dashboard</strong>
                    <small>Access your assistance services and account</small>
                  </span>
                  <ArrowRight aria-hidden="true" />
                </motion.button>
                <motion.button
                  type="button"
                  className="home-dashboard-card"
                  onClick={() => onRoleSelect('government')}
                  {...revealProps(0.06)}
                  whileHover={shouldReduceMotion ? undefined : { x: 3 }}
                >
                  <span className="home-dashboard-icon home-dashboard-admin"><LayoutDashboard aria-hidden="true" /></span>
                  <span className="home-dashboard-copy">
                    <strong>Admin dashboard</strong>
                    <small>Coordinate government response</small>
                  </span>
                  <ArrowRight aria-hidden="true" />
                </motion.button>
                <motion.button
                  type="button"
                  className="home-dashboard-card"
                  onClick={() => onRoleSelect('rescue-center')}
                  {...revealProps(0.12)}
                  whileHover={shouldReduceMotion ? undefined : { x: 3 }}
                >
                  <span className="home-dashboard-icon home-dashboard-center"><Building2 aria-hidden="true" /></span>
                  <span className="home-dashboard-copy">
                    <strong>Rescue-center dashboard</strong>
                    <small>Manage your center and guests</small>
                  </span>
                  <ArrowRight aria-hidden="true" />
                </motion.button>
              </div>
            </motion.aside>
          </div>
        </section>

        <section className="home-services" id="helplines" aria-labelledby="services-title">
          <div className="home-container">
            <motion.div className="home-section-heading" {...revealProps()}>
              <div>
                <p className="home-section-label">ESSENTIAL SERVICES</p>
                <h2 id="services-title">Emergency help and first aid</h2>
              </div>
            </motion.div>
            <div className="home-service-grid">
              <motion.article
                className="home-service-card home-service-emergency"
                {...serviceCardProps()}
              >
                <header className="home-service-heading">
                  <span className="home-service-icon"><PhoneCall aria-hidden="true" /></span>
                  <h3>Call India's emergency number</h3>
                </header>
                <p>112 is India's Emergency Response Support System number. If you are elsewhere, call your local official emergency number.</p>
                <div className="home-service-actions">
                  <a className="home-service-link" href="tel:112">Call 112 <ArrowRight aria-hidden="true" /></a>
                  <a className="home-official-link" href="https://112.gov.in/" target="_blank" rel="noopener noreferrer">
                    <span><strong>112.gov.in</strong> - official information</span>
                    <ExternalLink aria-hidden="true" />
                  </a>
                </div>
              </motion.article>
              <motion.article className="home-service-card home-service-first-aid" {...serviceCardProps(0.08)}>
                <header className="home-service-heading">
                  <span className="home-service-icon"><HeartPulse aria-hidden="true" /></span>
                  <h3>First-aid guidance</h3>
                </header>
                <p>Open the existing first-aid guide without signing in. For urgent or serious injury, call emergency services.</p>
                <div className="home-service-actions">
                  <button type="button" className="home-service-link" onClick={onOpenFirstAid}>
                    Open first-aid guide <BookOpen aria-hidden="true" />
                  </button>
                </div>
              </motion.article>
            </div>
          </div>
        </section>

        <section className="home-questions" aria-labelledby="home-questions-title">
          <div className="home-container home-questions-layout">
            <header className="home-section-heading">
              <h2 id="home-questions-title">Questions about shelter and requests</h2>
            </header>
            <div className="home-questions-list">
              <details open>
                <summary>Can I find shelter without signing in?<ChevronDown aria-hidden="true" /></summary>
                <div className="home-question-answer">
                  <p>Yes. Search by place or camp name, or use your location to find verified camps nearby. You can request shelter as a guest.</p>
                  <a href={nearbyShelterHref} onClick={openNearbyShelter}>Find nearby shelter <ArrowRight aria-hidden="true" /></a>
                </div>
              </details>
              <details>
                <summary>When is my bed reserved?<ChevronDown aria-hidden="true" /></summary>
                <div className="home-question-answer">
                  <p>The camp reserves a bed once it approves your request. Check the reservation deadline on your tracking page and bring your request ID when you arrive.</p>
                </div>
              </details>
              <details>
                <summary>How do I track an assistance request?<ChevronDown aria-hidden="true" /></summary>
                <div className="home-question-answer">
                  <p>Save the private tracking link shown after you submit. If you were signed in, you can also follow it under Track Requests in your citizen dashboard.</p>
                </div>
              </details>
            </div>
          </div>
        </section>

        <section className="home-request-checklist" aria-labelledby="home-request-checklist-title">
          <div className="home-container">
            <header className="home-section-heading">
              <h2 id="home-request-checklist-title">Before you send a request</h2>
            </header>
            <ul role="list">
              <li>
                <MapPin aria-hidden="true" />
                <div>
                  <h3>Where help is needed</h3>
                  <p>For an assistance request, confirm the address or place a pin on the map.</p>
                </div>
              </li>
              <li>
                <UsersRound aria-hidden="true" />
                <div>
                  <h3>How many people need help</h3>
                  <p>Count everyone who needs help or a bed. For assistance, choose the type of help you need.</p>
                </div>
              </li>
              <li>
                <PhoneCall aria-hidden="true" />
                <div>
                  <h3>A phone number you can answer</h3>
                  <p>Contact details are optional. If you share a number, use one you or someone in your group can answer.</p>
                </div>
              </li>
            </ul>
          </div>
        </section>
      </main>

      <footer className="home-footer">
        <div className="home-container">
          <div className="home-footer-inner">
            <div className="home-footer-group">
              <a className="home-brand" href="#top" aria-label="ResQ-Reach home">
                <span className="home-brand-mark"><img src={`${import.meta.env.BASE_URL}resq-logo.svg`} alt="" width="35" height="35" /></span>
                <span>ResQ<span>-Reach</span></span>
              </a>
              <p>For immediate danger, call your local emergency number.</p>
              <a className="home-footer-call" href="tel:112"><PhoneCall aria-hidden="true" /> Call 112 in India</a>
            </div>
            <nav className="home-footer-group" aria-labelledby="footer-services-title">
              <h2 id="footer-services-title">Quick links</h2>
              <ul>
                <li><a href="#helplines">Emergency helplines</a></li>
                <li><button type="button" onClick={onOpenFirstAid}>First-aid guide</button></li>
              </ul>
            </nav>
            <section className="home-footer-group" aria-labelledby="footer-government-title">
              <h2 id="footer-government-title">Government contacts in India</h2>
              <p>NDMA control room</p>
              <a href="mailto:controlroom@ndma.gov.in">controlroom@ndma.gov.in</a>
              <a href="https://sachet.ndma.gov.in/HelpDesk" target="_blank" rel="noopener noreferrer">
                NDMA help desk <ExternalLink aria-hidden="true" />
              </a>
            </section>
          </div>
          <div className="home-footer-bottom">
            <small>© {new Date().getFullYear()} ResQ-Reach</small>
          </div>
        </div>
      </footer>

      <button
        type="button"
        className="home-sos-float"
        onClick={() => setSosOpen(true)}
        aria-haspopup="dialog"
        aria-label="Request emergency help through ResQ-Reach"
      >
        <AlertTriangle aria-hidden="true" />
        <span>SOS</span>
      </button>

      {sosOpen && <AssistanceDialog onClose={() => setSosOpen(false)} />}

    </div>
  );
};
