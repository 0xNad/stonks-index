"use client";

import { EmptyState, Screen } from "../screen";

export default function VisibilityError({ reset }: { reset: () => void }) {
  return <Screen section="/visibility/" title="AI visibility">
    <EmptyState title="Could not load token visibility.">
      <p><button className="button" type="button" onClick={reset}>Try again</button></p>
    </EmptyState>
  </Screen>;
}
