"use client";

import { EmptyState, Screen } from "../screen";

export default function AssetsError({ reset }: { reset: () => void }) {
  return <Screen section="/assets/" title="Assets">
    <EmptyState title="Could not load asset readings.">
      <p><button className="button" type="button" onClick={reset}>Try again</button></p>
    </EmptyState>
  </Screen>;
}
