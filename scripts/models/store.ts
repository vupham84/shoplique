import { shopify } from '../package.json';
import { Theme } from './theme';

export interface StoreDefinition {
  id: string,
  handle: string,
  alias: string,
  name: string,
  theme: string,
  themes?: string[]
}

export interface Options {
  command: 'backup' | 'restore' | 'pull' | 'push' | 'verify' | 'deploy';
  store?: string;
  theme?: string;

  local?: boolean;
  verify?: boolean;
  commit?: boolean;
  push?: boolean;
  merge?: boolean;
}

export class Store {
  private options: Options;
  private definition: StoreDefinition;

  get theme() {
    return new Theme(this.definition, this.options);
  }

  static get AVAILABLE_STORES() {
    return shopify.stores.map((store) => store.handle || store.id);
  }

  constructor(identifier: string, options: Options) {
    const definition = shopify.stores.find((store) => {
      const { id, handle, alias, name } = store;

      if (id === identifier || handle === identifier || alias === identifier || name === identifier) {
        return true;
      } else if (handle) {
        const identifiers = [`${handle}.myshopify.com`, `https://${handle}.myshopify.com`];

        return identifiers.includes(identifier);
      }

      return false;
    });

    if (!definition) {
      throw new Error(`Store '${identifier}' not found!`);
    }

    this.options = options;
    this.definition = definition;
  }
}