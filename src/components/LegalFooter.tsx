export function LegalFooter() {
  return (
    <footer className="px-4 py-5 text-center text-xs text-zinc-600">
      <nav aria-label="Legal" className="flex flex-wrap justify-center gap-x-5 gap-y-2">
        <a className="underline underline-offset-4 hover:text-zinc-950" href="/terms">Terms of Service</a>
        <a className="underline underline-offset-4 hover:text-zinc-950" href="/privacy">Privacy Policy</a>
      </nav>
    </footer>
  );
}
