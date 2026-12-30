import { config } from '../config/environment';

// Enhanced API service that works with multiple backend types
export class BackendApiService {
  private token: string | null = null;
  private isOfflineMode: boolean = false;
  private maxRetries: number = 1; // Reduced retries to prevent timeout
  private retryDelay: number = 500; // Reduced delay to 0.5 seconds
  private baseURL = config.api.baseUrl;

  constructor() {
    // Get token from localStorage on initialization
    this.token = localStorage.getItem('authToken');
    
    // Initialize backend availability check
    this.initializeBackend();
  }

  private async initializeBackend() {
    await this.retryConnection();
  }

  setToken(token: string | null) {
    this.token = token;
    if (token) {
      localStorage.setItem('authToken', token);
    } else {
      localStorage.removeItem('authToken');
    }
  }

  getToken() {
    return this.token || localStorage.getItem('authToken');
  }

  public isOffline(): boolean {
    return this.isOfflineMode;
  }

  // Method to manually retry backend connection
  public async retryConnection(): Promise<boolean> {
    try {
      const response = await fetch(this.apiUrl('/health'), {
        signal: AbortSignal.timeout(config.api.timeout),
      });
      this.isOfflineMode = !response.ok;
      return response.ok;
    } catch (error) {
      this.isOfflineMode = true;
      return false;
    }
  }

  // Get current backend information
  public getBackendInfo() {
    return {
      name: this.isOfflineMode ? 'Offline Mode' : 'ResQ-Reach API',
      type: this.isOfflineMode ? 'offline' : config.api.backendType,
      baseUrl: this.baseURL,
      isOffline: this.isOfflineMode,
    };
  }

  private async sleep(ms: number): Promise<void> {
    return new Promise(resolve => setTimeout(resolve, ms));
  }

  private async requestWithRetry<T>(
    endpoint: string,
    options: RequestInit = {},
    retryCount: number = 0
  ): Promise<T> {
    // Add timeout to prevent long-running operations
    const timeoutPromise = new Promise<never>((_, reject) => {
      setTimeout(() => reject(new Error('Request timeout')), 5000); // 5 second timeout
    });

    try {
      return await Promise.race([
        this.request<T>(endpoint, options),
        timeoutPromise
      ]);
    } catch (error) {
      // If it's an offline error and we haven't exhausted retries, try switching backends
      if (error instanceof Error && error.message === 'OFFLINE_MODE' && retryCount < this.maxRetries) {
        console.log(`🔄 Attempt ${retryCount + 1}: Trying to switch backends...`);
        
        await this.sleep(this.retryDelay * (retryCount + 1)); // Exponential backoff
        
        const switched = await this.retryConnection();
        if (switched) {
          return await this.requestWithRetry<T>(endpoint, options, retryCount + 1);
        }
      }
      
      throw error;
    }
  }

  private async request<T>(
    endpoint: string, 
    options: RequestInit = {}
  ): Promise<T> {
    let response: Response;
    try {
      const headers = new Headers(options.headers);
      headers.set('Content-Type', 'application/json');
      const token = this.getToken();
      if (token) {
        headers.set('Authorization', `Bearer ${token}`);
      }
      response = await fetch(this.apiUrl(endpoint), {
        ...options,
        headers,
        signal: AbortSignal.timeout(config.api.timeout),
      });
      this.isOfflineMode = false;
    } catch (error) {
      this.isOfflineMode = true;
      throw new Error('OFFLINE_MODE', { cause: error });
    }

    if (!response.ok) {
      const body = await response.json().catch(() => null);
      throw new Error(body?.message || body?.error || `API request failed (${response.status})`);
    }
    if (response.status === 204) {
      return undefined as T;
    }
    return response.json() as Promise<T>;
  }

  private apiUrl(endpoint: string): string {
    const base = this.baseURL.replace(/\/$/, '');
    const path = endpoint.startsWith('/api/') && base.endsWith('/api')
      ? endpoint.slice(4)
      : endpoint;
    return `${base}${path.startsWith('/') ? path : `/${path}`}`;
  }

  async get<T>(endpoint: string): Promise<T> {
    return this.requestWithRetry<T>(endpoint, { method: 'GET' });
  }

  async post<T>(endpoint: string, data?: any): Promise<T> {
    return this.requestWithRetry<T>(endpoint, {
      method: 'POST',
      body: data ? JSON.stringify(data) : undefined,
    });
  }

  async put<T>(endpoint: string, data?: any): Promise<T> {
    return this.requestWithRetry<T>(endpoint, {
      method: 'PUT',
      body: data ? JSON.stringify(data) : undefined,
    });
  }

  async delete<T>(endpoint: string): Promise<T> {
    return this.requestWithRetry<T>(endpoint, { method: 'DELETE' });
  }

  async patch<T>(endpoint: string, data?: any): Promise<T> {
    return this.requestWithRetry<T>(endpoint, {
      method: 'PATCH',
      body: data ? JSON.stringify(data) : undefined,
    });
  }

  // Method to manually switch backend (disabled in offline-first mode)
  async switchBackend(backendName: string): Promise<boolean> {
    console.log('📱 Offline-first mode: Backend switching disabled');
    return false;
  }
}

export const backendApiService = new BackendApiService();