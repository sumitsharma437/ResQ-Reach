import React, { useState, useRef } from "react";
import {
  Menu,
  LogOut,
  Volume2,
  Sun,
  Moon,
} from "lucide-react";
import { Button } from "./ui/button";
import { useLanguage } from "./LanguageContext";
import { ConnectivityIndicator } from "./ConnectivityIndicator";
import { toast } from "sonner@2.0.3";
import { EmergencyRequestLauncher } from './EmergencyRequestLauncher';

interface HeaderProps {
  onMenuToggle: () => void;
  menuOpen?: boolean;
  onLogout?: () => void;
  theme?: 'light' | 'dark';
  onToggleTheme?: () => void;
}

export const Header: React.FC<HeaderProps> = ({
  onMenuToggle,
  menuOpen,
  onLogout,
  theme = 'light',
  onToggleTheme,
}) => {
  const { translate } = useLanguage();
  const [isBuzzerActive, setIsBuzzerActive] = useState(false);
  const audioContextRef = useRef<AudioContext | null>(null);
  const oscillatorRef = useRef<OscillatorNode | null>(null);
  const gainNodeRef = useRef<GainNode | null>(null);
  const buzzerTimeoutRef = useRef<NodeJS.Timeout | null>(null);

  const handleBuzzer = () => {
    if (isBuzzerActive) {
      // Stop the buzzer if it's already active
      stopBuzzer();
      return;
    }

    try {
      // Create audio context and oscillator for loud buzzer sound
      audioContextRef.current = new (window.AudioContext ||
        (window as any).webkitAudioContext)();
      const audioContext = audioContextRef.current;

      // Create oscillator and gain nodes
      oscillatorRef.current = audioContext.createOscillator();
      gainNodeRef.current = audioContext.createGain();

      const oscillator = oscillatorRef.current;
      const gainNode = gainNodeRef.current;

      // Configure the buzzer sound - loud, attention-grabbing tone
      oscillator.type = "square"; // Square wave for harsh buzzer sound
      oscillator.frequency.value = 800; // 800Hz - loud and attention-grabbing
      gainNode.gain.value = 0.3; // Loud but not ear-damaging

      // Connect audio nodes
      oscillator.connect(gainNode);
      gainNode.connect(audioContext.destination);

      // Start the buzzer
      oscillator.start();
      setIsBuzzerActive(true);

      // Create pulsing effect
      const pulseInterval = setInterval(() => {
        if (gainNodeRef.current) {
          gainNodeRef.current.gain.value =
            gainNodeRef.current.gain.value === 0.3 ? 0.1 : 0.3;
        }
      }, 200);

      // Stop after 30 seconds
      buzzerTimeoutRef.current = setTimeout(() => {
        clearInterval(pulseInterval);
        stopBuzzer();
      }, 30000);

      toast.success(translate("emergencyBuzzerActivated"));
    } catch (error) {
      console.error("Error starting buzzer:", error);
      toast.error(translate("buzzerPermissionError"));
    }
  };

  const stopBuzzer = () => {
    try {
      if (oscillatorRef.current) {
        oscillatorRef.current.stop();
        oscillatorRef.current = null;
      }
      if (audioContextRef.current) {
        audioContextRef.current.close();
        audioContextRef.current = null;
      }
      if (buzzerTimeoutRef.current) {
        clearTimeout(buzzerTimeoutRef.current);
        buzzerTimeoutRef.current = null;
      }
      gainNodeRef.current = null;
      setIsBuzzerActive(false);
      toast.info(translate("emergencyBuzzerStopped"));
    } catch (error) {
      console.error("Error stopping buzzer:", error);
    }
  };

  // Cleanup on unmount
  React.useEffect(() => {
    return () => {
      if (buzzerTimeoutRef.current) {
        clearTimeout(buzzerTimeoutRef.current);
      }
      stopBuzzer();
    };
  }, []);

  const handleLogout = () => {
    if (onLogout) {
      onLogout();
      toast.success(translate("loggedOutSuccessfully"));
    }
  };

  return (
      <header className="app-header">
        <div className="app-header-inner">
        <Button
          variant="ghost"
          size="icon"
          onClick={onMenuToggle}
          className={menuOpen === undefined ? 'app-header-icon' : 'app-header-icon citizen-menu-toggle'}
          aria-label={menuOpen ? 'Close navigation menu' : 'Open navigation menu'}
          aria-expanded={menuOpen}
          aria-controls={menuOpen === undefined ? undefined : 'citizen-navigation'}
        >
          <Menu className="h-6 w-6" />
        </Button>

        <div className="app-header-brand">
          <span className="app-header-mark"><img src={`${import.meta.env.BASE_URL}resq-logo.svg`} alt="" width="32" height="32" /></span>
          <span>ResQ-Reach</span>
        </div>

        <div className="app-header-status">
          <ConnectivityIndicator />
        </div>

        <div className="app-header-actions">
          <EmergencyRequestLauncher className="phase04-primary-button app-header-alert">
            {translate('emergencyAlert')}
          </EmergencyRequestLauncher>

          <Button
            onClick={handleBuzzer}
            className={`${
              isBuzzerActive
                ? "app-header-alert is-active"
                : "app-header-secondary"
            }`}
            aria-pressed={isBuzzerActive}
          >
            <Volume2
              className={`h-4 w-4 mr-2 ${isBuzzerActive ? "animate-bounce" : ""}`}
            />
            {isBuzzerActive ? 'Stop alarm' : 'Sound alarm'}
          </Button>

          <Button
            onClick={onToggleTheme}
            variant="ghost"
            size="icon"
            className="app-header-icon"
            aria-label={`Switch to ${theme === 'dark' ? 'light' : 'dark'} mode`}
            title={`Switch to ${theme === 'dark' ? 'light' : 'dark'} mode`}
          >
            {theme === 'dark' ? <Sun className="h-5 w-5" /> : <Moon className="h-5 w-5" />}
          </Button>

          <Button
            onClick={handleLogout}
            variant="ghost"
            className="app-header-icon app-header-logout"
          >
            <LogOut className="h-5 w-5 mr-2" />
            {translate("logout")}
          </Button>
        </div>
        </div>
      </header>
  );
};
