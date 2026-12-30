import React, { useState, useEffect } from 'react';
import { Wifi, WifiOff } from 'lucide-react';
import { Badge } from './ui/badge';
import { backendApiService } from '../services/backendApiService';

export const ConnectivityIndicator: React.FC = () => {
  const [status, setStatus] = useState<'checking' | 'online' | 'limited' | 'offline'>('checking');

  useEffect(() => {
    let active = true;
    const checkConnectivity = async () => {
      try {
        const health = await backendApiService.get<{ ready: boolean }>('/health');
        if (active) setStatus(health.ready ? 'online' : 'limited');
      } catch {
        if (active) setStatus('offline');
      }
    };

    // Check connectivity every 30 seconds
    const interval = setInterval(checkConnectivity, 30000);

    // Also check when component mounts
    checkConnectivity();

    return () => {
      active = false;
      clearInterval(interval);
    };
  }, []);

  if (status === 'online') {
    return (
      <Badge variant="secondary" className="bg-green-100 text-green-800 border-green-200">
        <Wifi className="h-3 w-3 mr-1" />
        Online
      </Badge>
    );
  }

  return (
    <Badge variant="secondary" className="bg-yellow-100 text-yellow-800 border-yellow-200">
      <WifiOff className="h-3 w-3 mr-1" />
      {status === 'checking' ? 'Connecting' : status === 'limited' ? 'Service limited' : 'Offline'}
    </Badge>
  );
};
