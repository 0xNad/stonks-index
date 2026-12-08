import { existsSync } from "node:fs";
import { join } from "node:path";
import type { Asset, MarketUniverse } from "../core/types";
import { readJson, stamp, writeJson } from "../storage";

export type Basket = Pick<Asset, "id" | "name" | "symbol">[];

export function validFrozenBasket(assets: readonly Pick<Asset, "id">[]): boolean {
  return assets.length === 6 && new Set(assets.map(asset => asset.id)).size === 6
    && ["bitcoin", "ethereum", "solana"].every((id, index) => assets[index]?.id === id);
}

export function readFrozenBasket(state: string): Basket | null {
  const path = join(state, "basket.json");
  return existsSync(path) ? readJson<Basket>(path) : null;
}

export function freezeBasket(state: string, universe: MarketUniverse, at: number): Basket | null {
  if (!validFrozenBasket(universe.basket)) return null;
  const basket = universe.basket.map(({ id, name, symbol }) => ({ id, name, symbol }));
  const date = stamp(at);
  const { source, capturedFrom, capturedTo, missing } = universe;
  writeJson(join(state, "method-events", date + "-basket-frozen.json"), {
    date, code: "basket-frozen", basket, source, capturedFrom, capturedTo, missing,
  }, true);
  writeJson(join(state, "basket.json"), basket, true);
  return basket;
}
