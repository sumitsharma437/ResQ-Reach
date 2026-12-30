// Environment configuration for API endpoints and settings

export const config = {
  // Use Vite's local API proxy in development; deployments may override this URL.
  api: {
    baseUrl: import.meta.env.VITE_API_BASE_URL || '/api',
    timeout: 5000,
    retryAttempts: 1,
    backendType: 'express',
  },
  
  // Authentication settings
  auth: {
    tokenKey: 'authToken',
    userKey: 'user',
  },
  
  // Map settings
  map: {
    defaultCenter: {
      lat: 12.9716,
      lng: 77.5946
    },
    defaultZoom: 12,
    searchRadius: 50, // kilometers
  },
  
  // Emergency settings
  emergency: {
    defaultContactNumber: '8838724140',
    buzzerDuration: 30000, // 30 seconds
  },
  
  // Language settings
  languages: {
    default: 'en',
    supported: [
      { code: 'en', name: 'English', nativeName: 'English' },
      { code: 'hi', name: 'Hindi', nativeName: 'हिंदी' },
      { code: 'ta', name: 'Tamil', nativeName: 'தமிழ்' },
      { code: 'te', name: 'Telugu', nativeName: 'తెలుగు' },
      { code: 'kn', name: 'Kannada', nativeName: 'ಕನ್ನಡ' },
      { code: 'ml', name: 'Malayalam', nativeName: 'മലയാളം' },
      { code: 'bn', name: 'Bengali', nativeName: 'বাংলা' },
      { code: 'gu', name: 'Gujarati', nativeName: 'ગુજરાતી' },
      { code: 'as', name: 'Assamese', nativeName: 'অসমীয়া' },
      { code: 'mr', name: 'Marathi', nativeName: 'मराठी' }
    ]
  },
  
  // Development settings
  development: {
    enableMockData: false,
    enableLogging: true,
    mockOtp: '123456',
  }
};
