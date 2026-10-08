import { Link, NavLink, Route, Routes } from 'react-router-dom'
import { Button } from '@/components/ui/button'
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from '@/components/ui/tooltip'
import Landing from '@/pages/landing'
import Fairness from '@/pages/fairness'

/** 置灰导航项（Coming soon） */
function DisabledNavItem({ label }: { label: string }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span className="cursor-not-allowed text-sm text-muted-foreground/50 select-none">
          {label}
        </span>
      </TooltipTrigger>
      <TooltipContent>Coming soon</TooltipContent>
    </Tooltip>
  )
}

function SiteNav() {
  return (
    <TooltipProvider>
      <header className="glass-strong sticky top-0 z-50 border-b border-white/50">
        <div className="mx-auto flex h-14 max-w-6xl items-center justify-between px-4 sm:px-6">
          <Link to="/" className="font-heading text-base font-bold tracking-tight">
            Proof<span className="text-primary">Play</span>
          </Link>
          <nav className="hidden items-center gap-6 md:flex">
            <Link
              to="/#games"
              className="text-sm text-muted-foreground transition-colors duration-150 hover:text-foreground"
            >
              Games
            </Link>
            <NavLink
              to="/fairness"
              className={({ isActive }) =>
                `text-sm transition-colors duration-150 ${
                  isActive
                    ? 'font-semibold text-foreground'
                    : 'text-muted-foreground hover:text-foreground'
                }`
              }
            >
              Fairness
            </NavLink>
            <DisabledNavItem label="Protocol" />
            <DisabledNavItem label="Developers" />
          </nav>
          <Button asChild size="sm" className="font-heading">
            <Link to="/#games">Play Poker</Link>
          </Button>
        </div>
      </header>
    </TooltipProvider>
  )
}

function SiteFooter() {
  return (
    <footer className="border-t border-border bg-background">
      <div className="mx-auto flex max-w-6xl flex-col gap-6 px-4 py-10 sm:px-6 md:flex-row md:items-start md:justify-between">
        <div className="flex flex-col gap-1.5">
          <span className="font-heading text-sm font-bold">
            Proof<span className="text-primary">Play</span>
          </span>
          <span className="max-w-xs text-xs text-muted-foreground">
            A zero-knowledge gaming platform on Monad. Every hand provably fair.
          </span>
        </div>
        <div className="flex gap-12 text-sm">
          <div className="flex flex-col gap-2">
            <span className="text-xs font-semibold tracking-widest text-muted-foreground">
              PLATFORM
            </span>
            <Link to="/#games" className="text-muted-foreground hover:text-foreground">
              Games
            </Link>
            <Link to="/fairness" className="text-muted-foreground hover:text-foreground">
              Fairness
            </Link>
            <TooltipProvider>
              <Tooltip>
                <TooltipTrigger asChild>
                  <span className="cursor-not-allowed text-muted-foreground/50">
                    Protocol
                  </span>
                </TooltipTrigger>
                <TooltipContent>Coming soon</TooltipContent>
              </Tooltip>
            </TooltipProvider>
          </div>
          <div className="flex flex-col gap-2">
            <span className="text-xs font-semibold tracking-widest text-muted-foreground">
              RESOURCES
            </span>
            <a
              href="https://github.com"
              target="_blank"
              rel="noreferrer"
              className="text-muted-foreground hover:text-foreground"
            >
              GitHub
            </a>
            <TooltipProvider>
              <Tooltip>
                <TooltipTrigger asChild>
                  <span className="cursor-not-allowed text-muted-foreground/50">
                    Docs
                  </span>
                </TooltipTrigger>
                <TooltipContent>Coming soon</TooltipContent>
              </Tooltip>
            </TooltipProvider>
          </div>
        </div>
      </div>
      <div className="border-t border-border">
        <div className="mx-auto flex max-w-6xl items-center justify-between px-4 py-4 text-[11px] text-muted-foreground sm:px-6">
          <span>ProofPlay · Monad Metropolis Hackathon 2026</span>
          <span>Design prototype — proofs shown are simulated</span>
        </div>
      </div>
    </footer>
  )
}

export default function App() {
  return (
    <div className="flex min-h-screen flex-col bg-background">
      <SiteNav />
      <main className="flex-1">
        <Routes>
          <Route path="/" element={<Landing />} />
          <Route path="/fairness" element={<Fairness />} />
        </Routes>
      </main>
      <SiteFooter />
    </div>
  )
}
