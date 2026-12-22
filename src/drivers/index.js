import { androidDriver } from './android.js';
import { iosDriver } from './ios.js';
import { linuxDriver, macosDriver, windowsDriver } from './desktop.js';

export const BUILTIN_DRIVERS = {
  android: androidDriver,
  ios: iosDriver,
  windows: windowsDriver,
  macos: macosDriver,
  linux: linuxDriver,
};

/**
 * Create a driver registry. Additional drivers can be registered to extend
 * WonderWrap with new targets; each driver must provide:
 *   { id, label, support(platform), tools(ctx), build(ctx) }
 */
export function createDriverRegistry(extra = []) {
  const map = new Map(Object.entries(BUILTIN_DRIVERS));
  const registry = {
    get(id) {
      return map.get(id) || null;
    },
    has(id) {
      return map.has(id);
    },
    list() {
      return [...map.values()];
    },
    register(driver) {
      assertDriver(driver);
      map.set(driver.id, driver);
      return registry;
    },
  };
  for (const driver of extra) registry.register(driver);
  return registry;
}

function assertDriver(driver) {
  if (!driver || typeof driver !== 'object') throw new TypeError('A driver must be an object.');
  if (typeof driver.id !== 'string' || !driver.id) throw new TypeError('A driver needs a string "id".');
  if (typeof driver.support !== 'function') throw new TypeError(`Driver "${driver.id}" needs a support(platform) function.`);
  if (typeof driver.tools !== 'function') throw new TypeError(`Driver "${driver.id}" needs a tools(context) function.`);
  if (typeof driver.build !== 'function') throw new TypeError(`Driver "${driver.id}" needs a build(context) function.`);
}

export const defaultRegistry = createDriverRegistry();

export { androidDriver, iosDriver, windowsDriver, macosDriver, linuxDriver };
