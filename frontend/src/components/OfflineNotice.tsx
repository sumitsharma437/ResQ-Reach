import React, { useEffect, useState } from 'react';
import { Alert, AlertDescription } from './ui/alert';
import { WifiOff } from 'lucide-react';

export const OfflineNotice: React.FC = () => {
  const [isOffline, setIsOffline] = useState(() => !navigator.onLine);

  useEffect(() => {
    const updateConnection = () => setIsOffline(!navigator.onLine);
    window.addEventListener('online', updateConnection);
    window.addEventListener('offline', updateConnection);
    return () => {
      window.removeEventListener('online', updateConnection);
      window.removeEventListener('offline', updateConnection);
    };
  }, []);

  if (!isOffline) {
    return null;
  }

  return (
    <div className="fixed top-4 right-4 z-50 max-w-md" role="status" aria-live="polite">
      <Alert className="border-amber-500 bg-amber-50">
        <div className="flex items-center">
          <WifiOff className="h-4 w-4 text-amber-700 mr-2" />
          <AlertDescription className="text-amber-900">
            <strong>You are offline.</strong> Saved information may be out of date. Verify details with official local services.
          </AlertDescription>
        </div>
      </Alert>
    </div>
  );
};