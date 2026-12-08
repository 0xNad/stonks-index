import Link from "next/link";
import { EmptyState, Screen } from "./screen";

export default function NotFound() {
  return <Screen title="Page not found">
    <EmptyState mascot title="There is no page at this address.">
      <p><Link href="/">Back to the board</Link></p>
    </EmptyState>
  </Screen>;
}
