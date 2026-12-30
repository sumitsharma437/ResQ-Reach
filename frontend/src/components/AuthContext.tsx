import React, { createContext, useContext, useState, useEffect } from 'react';
import { httpAuthService, type ProfileUpdate, type RegisterData, type User } from '../services/httpAuthService';

type UserRole = User['role'];

interface AuthContextType {
  user: User | null;
  userRole: UserRole | null;
  isAuthenticated: boolean;
  isLoading: boolean;
  login: (email: string, password: string) => Promise<boolean>;
  governmentLogin: (employeeId: string, password: string) => Promise<boolean>;
  rescueCenterLogin: (centerId: string, password: string) => Promise<boolean>;
  signup: (email: string, password: string, userData: RegisterData) => Promise<boolean>;
  logout: () => Promise<void>;
  updateProfile: (userData: ProfileUpdate) => Promise<void>;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

export const useAuth = () => {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
};

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [user, setUser] = useState<User | null>(null);
  const [userRole, setUserRole] = useState<UserRole | null>(null);
  const [isAuthenticated, setIsAuthenticated] = useState(false);
  const [isLoading, setIsLoading] = useState(true);

  // Check for existing session on mount
  useEffect(() => {
    let mounted = true;
    
    const initializeAuth = async () => {
      try {
        await checkSession();
      } catch (error) {
        console.error('Error initializing auth:', error);
      } finally {
        if (mounted) {
          setIsLoading(false);
        }
      }
    };

    initializeAuth();
    
    return () => {
      mounted = false;
    };
  }, []);

  const checkSession = async () => {
    if (!httpAuthService.getStoredToken()) return;
    try {
      const currentUser = await httpAuthService.getCurrentUser();
      setUser(currentUser);
      setUserRole(currentUser.role);
      setIsAuthenticated(true);
    } catch {
      await httpAuthService.logout();
    }
  };

  // Removed loadUserProfile - handled by checkSession now

  const login = async (email: string, password: string): Promise<boolean> => {
    try {
      setIsLoading(true);
      
      const response = await httpAuthService.login(email, password);
      
      setUser(response.user);
      setUserRole(response.user.role);
      setIsAuthenticated(true);
      return true;
    } catch (error) {
      console.error('Login error:', error);
      return false;
    } finally {
      setIsLoading(false);
    }
  };

  const signup = async (email: string, password: string, userData: RegisterData): Promise<boolean> => {
    try {
      setIsLoading(true);
      
      const signupData = {
        email,
        password,
        ...userData
      };
      
      const response = await httpAuthService.register(signupData);
      
      setUser(response.user);
      setUserRole(response.user.role);
      setIsAuthenticated(true);
      return true;
    } catch (error) {
      console.error('Signup error:', error);
      return false;
    } finally {
      setIsLoading(false);
    }
  };

  const governmentLogin = async (employeeId: string, password: string): Promise<boolean> => {
    try {
      setIsLoading(true);
      const response = await httpAuthService.governmentLogin(employeeId, password);
      
      setUser(response.user);
      setUserRole(response.user.role);
      setIsAuthenticated(true);
      return true;
    } catch (error) {
      console.error('Government login error:', error);
      return false;
    } finally {
      setIsLoading(false);
    }
  };

  const rescueCenterLogin = async (centerId: string, password: string): Promise<boolean> => {
    try {
      setIsLoading(true);
      const response = await httpAuthService.rescueCenterLogin(centerId, password);
      
      setUser(response.user);
      setUserRole(response.user.role);
      setIsAuthenticated(true);
      return true;
    } catch (error) {
      console.error('Rescue center login error:', error);
      return false;
    } finally {
      setIsLoading(false);
    }
  };

  const logout = async (): Promise<void> => {
    try {
      await httpAuthService.logout();
      setUser(null);
      setUserRole(null);
      setIsAuthenticated(false);
    } catch (error) {
      console.error('Logout error:', error);
    }
  };

  const updateProfile = async (updatedData: ProfileUpdate) => {
    if (!user) throw new Error('Sign in to edit your profile.');
    const profile = await httpAuthService.updateProfile(updatedData);
    setUser((current) => current?.id === profile.id ? profile : current);
  };

  return (
    <AuthContext.Provider
      value={{
        user,
        userRole,
        isAuthenticated,
        isLoading,
        login,
        governmentLogin,
        rescueCenterLogin,
        signup,
        logout,
        updateProfile
      }}
    >
      {children}
    </AuthContext.Provider>
  );
};
