/**
 * Chrome Notifications & click-handling service.
 * Persists notification click targets in chrome.storage.local so clicking
 * works reliably even after a Manifest V3 service worker restart.
 */

import {
  getNotificationTargets,
  setNotificationTargets,
} from './storage-service.js';
import { isTrustedLmsUrl } from '../utils/link-extractor.js';

const MAX_STORED_TARGETS = 200;

/**
 * Resolve a relative extension asset path to a full chrome-extension:// URL
 * when running inside Chrome (avoids "Unable to download all specified images"
 * errors in MV3 service workers).
 * @param {string | undefined} iconUrl
 */
function resolveIconUrl(iconUrl) {
  if (!iconUrl) return iconUrl;
  if (/^(https?:|data:|chrome-extension:|moz-extension:|safari-web-extension:)/i.test(iconUrl)) return iconUrl;
  if (typeof chrome !== 'undefined' && typeof chrome.runtime?.getURL === 'function') {
    return chrome.runtime.getURL(iconUrl);
  }
  return iconUrl;
}

/**
 * Wrapper around chrome.notifications.create supporting callback & runtime.lastError.
 */
function invokeCreate(notificationsApi, notificationId, options) {
  return new Promise((resolve, reject) => {
    try {
      notificationsApi.create(notificationId, options, (createdId) => {
        const lastErr = typeof chrome !== 'undefined' ? chrome.runtime?.lastError : null;
        if (lastErr) {
          reject(new Error(lastErr.message || 'Chrome refused to display the notification.'));
          return;
        }
        resolve(createdId || notificationId);
      });
    } catch (err) {
      reject(err);
    }
  });
}

/**
 * Show a desktop notification and record its validated click target.
 *
 * @param {{ notificationId: string, options: chrome.notifications.NotificationOptions, target: Record<string, any> }} payload
 * @param {{
 *   notificationsApi?: typeof chrome.notifications,
 *   getTargets?: () => Promise<Record<string, any>>,
 *   setTargets?: (t: Record<string, any>) => Promise<void>
 * }} [deps]
 */
export async function sendAssignmentNotification(payload, deps = {}) {
  const notificationsApi = deps.notificationsApi || chrome.notifications;
  const getTargets = deps.getTargets || getNotificationTargets;
  const setTargets = deps.setTargets || setNotificationTargets;

  if (!notificationsApi || typeof notificationsApi.create !== 'function') {
    throw new Error('Chrome Notifications API is unavailable. Reload the extension in chrome://extensions.');
  }

  // Surface permission denials clearly before attempting to display a banner.
  if (typeof notificationsApi.getPermissionLevel === 'function') {
    const level = await new Promise((resolve) => {
      try {
        notificationsApi.getPermissionLevel((res) => resolve(res));
      } catch {
        resolve('granted');
      }
    });
    if (level === 'denied') {
      throw new Error(
        'Notifications are blocked for Chrome. Enable them in your OS notification settings (Windows Settings → System → Notifications, or macOS System Settings → Notifications → Google Chrome).'
      );
    }
  }

  const { notificationId, options, target } = payload;
  const resolvedOptions = {
    ...options,
    iconUrl: resolveIconUrl(options.iconUrl),
  };

  // Store click target before showing notification to prevent race conditions.
  const targets = await getTargets();
  targets[notificationId] = target;

  // Bound map size to avoid unbounded growth.
  const keys = Object.keys(targets);
  if (keys.length > MAX_STORED_TARGETS) {
    keys
      .sort((a, b) => String(targets[a]?.sentAt || '').localeCompare(String(targets[b]?.sentAt || '')))
      .slice(0, keys.length - MAX_STORED_TARGETS)
      .forEach((oldKey) => {
        delete targets[oldKey];
      });
  }
  await setTargets(targets);

  try {
    await invokeCreate(notificationsApi, notificationId, resolvedOptions);
  } catch (err) {
    const msg = String(err?.message || '');
    // Fallback if a platform/Chrome build rejects buttons or requireInteraction.
    if (/button|interaction|unsupported|image|download/i.test(msg)) {
      const minimalOptions = {
        type: 'basic',
        iconUrl: resolvedOptions.iconUrl,
        title: resolvedOptions.title,
        message: resolvedOptions.message,
        contextMessage: resolvedOptions.contextMessage,
        priority: resolvedOptions.priority,
      };
      await invokeCreate(notificationsApi, notificationId, minimalOptions);
    } else {
      throw err;
    }
  }

  return notificationId;
}

/**
 * Handle a click on a desktop notification (body or action button).
 * Validates the target URL against the trusted SSN LMS domain before opening.
 *
 * @param {string} notificationId
 * @param {{
 *   notificationsApi?: typeof chrome.notifications,
 *   tabsApi?: typeof chrome.tabs,
 *   getTargets?: () => Promise<Record<string, any>>,
 *   setTargets?: (t: Record<string, any>) => Promise<void>
 * }} [deps]
 * @returns {Promise<{ opened: boolean, url?: string, reason?: string }>}
 */
export async function handleNotificationClick(notificationId, deps = {}) {
  const notificationsApi = deps.notificationsApi || chrome.notifications;
  const tabsApi = deps.tabsApi || chrome.tabs;
  const getTargets = deps.getTargets || getNotificationTargets;
  const setTargets = deps.setTargets || setNotificationTargets;

  const targets = await getTargets();
  const target = targets[notificationId];

  if (!target || !target.url) {
    if (notificationsApi?.clear) notificationsApi.clear(notificationId);
    return { opened: false, reason: 'NO_TARGET' };
  }

  if (!isTrustedLmsUrl(target.url)) {
    delete targets[notificationId];
    await setTargets(targets);
    if (notificationsApi?.clear) notificationsApi.clear(notificationId);
    return { opened: false, reason: 'UNTRUSTED_URL' };
  }

  await tabsApi.create({ url: target.url });

  delete targets[notificationId];
  await setTargets(targets);
  if (notificationsApi?.clear) notificationsApi.clear(notificationId);

  return { opened: true, url: target.url, isFallback: Boolean(target.isFallback) };
}

/**
 * Remove a stored target entry when a notification is dismissed by the user.
 */
export async function handleNotificationClosed(notificationId, deps = {}) {
  const getTargets = deps.getTargets || getNotificationTargets;
  const setTargets = deps.setTargets || setNotificationTargets;
  const targets = await getTargets();
  if (targets[notificationId]) {
    delete targets[notificationId];
    await setTargets(targets);
  }
}
