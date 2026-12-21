// hooks/usePushNotifications.ts
import { useState, useEffect, useCallback } from 'react';
import { AppState } from 'react-native';
import { useRouter } from 'expo-router';
import { pushNotificationService } from '../services/pushNotificationService';
import { queryClient } from '../lib/queryClient';

export interface UsePushNotificationsReturn {
  isEnabled: boolean;
  hasPermission: boolean;
  isLoading: boolean;
  toggleNotifications: (_enabled: boolean) => Promise<boolean>;
  checkPermission: () => Promise<void>;
  scheduleTestNotification: () => Promise<void>;
}

export const usePushNotifications = (): UsePushNotificationsReturn => {
  const router = useRouter();
  const [isEnabled, setIsEnabled] = useState(false);
  const [hasPermission, setHasPermission] = useState(false);
  const [isLoading, setIsLoading] = useState(true);

  const checkPermission = useCallback(async () => {
    try {
      const permissionStatus = await pushNotificationService.getPermissionStatus();
      const permissionGranted = permissionStatus === 'granted';

      setHasPermission(permissionGranted);
      setIsEnabled(permissionGranted);
    } catch {}
  }, []);

  const initializeNotifications = useCallback(async () => {
    try {
      setIsLoading(true);

      // Check current permission status
      const permissionStatus = await pushNotificationService.getPermissionStatus();
      const permissionGranted = permissionStatus === 'granted';

      setHasPermission(permissionGranted);
      setIsEnabled(permissionGranted);

      // If permission is granted, initialize the service
      if (permissionGranted) {
        await pushNotificationService.initialize();
      }
    } catch {
    } finally {
      setIsLoading(false);
    }
  }, []);

  const handleAppStateChange = useCallback(async (nextAppState: string) => {
    if (nextAppState === 'active') {
      await checkPermission();
    }
  }, [checkPermission]);

  // Check initial state
  useEffect(() => {
    initializeNotifications();
  }, [initializeNotifications]);

  // Listen for app state changes to refresh permission status
  useEffect(() => {
    const subscription = AppState.addEventListener('change', handleAppStateChange);
    return () => subscription.remove();
  }, [handleAppStateChange]);

  // Listen for user tapping a push notification banner to deep-link to the content
  useEffect(() => {
    let cleanupResponse: (() => void) | null = null;
    let cleanupReceived: (() => void) | null = null;

    void pushNotificationService.addNotificationResponseListener((data) => {
      void queryClient.invalidateQueries({ queryKey: ['feed'] });
      void queryClient.invalidateQueries({ queryKey: ['live-sessions'] });
      const route = typeof data?.route === 'string' ? data.route : null;
      if (route) {
        router.push(route as never);
      }
    }).then((unsub) => {
      cleanupResponse = unsub;
    });

    // Real-time feed & live status refresh when a push notification arrives in the foreground
    void pushNotificationService.addNotificationReceivedListener(() => {
      void queryClient.invalidateQueries({ queryKey: ['feed'] });
      void queryClient.invalidateQueries({ queryKey: ['live-sessions'] });
      void queryClient.invalidateQueries({ queryKey: ['mobile-app-config'] });
    }).then((unsub) => {
      cleanupReceived = unsub;
    });

    return () => {
      cleanupResponse?.();
      cleanupReceived?.();
    };
  }, [router]);

  const toggleNotifications = async (enabled: boolean): Promise<boolean> => {
    try {
      setIsLoading(true);

      if (enabled) {
        // Request permission and enable notifications
        const success = await pushNotificationService.initialize();
        
        if (success) {
          setIsEnabled(true);
          setHasPermission(true);
          return true;
        } else {
          setIsEnabled(false);
          setHasPermission(false);
          return false;
        }
      } else {
        // Disable notifications
        await pushNotificationService.cancelAllNotifications();
        await pushNotificationService.removePushToken();
        setIsEnabled(false);
        
        // Note: We can't revoke permissions programmatically on iOS
        // User must manually disable in system settings
        return true;
      }
    } catch {
      return false;
    } finally {
      setIsLoading(false);
    }
  };

  const scheduleTestNotification = async () => {
    try {
      await pushNotificationService.scheduleLocalNotification(
        'Test Notification',
        'This is a test notification from ClaudyGod Music!',
        { type: 'test' }
      );
    } catch (error) {
      throw error;
    }
  };

  return {
    isEnabled,
    hasPermission,
    isLoading,
    toggleNotifications,
    checkPermission,
    scheduleTestNotification,
  };
};
