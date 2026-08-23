import { type ReactNode } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ErrorBoundary } from '@/components/error-boundary';
import { Toaster } from '@/components/ui/toaster';
import { TooltipProvider } from '@/components/ui/tooltip';
import { RootboxShell } from '@/components/rootbox-shell';
import { RootboxProvider } from '@/lib/rootbox-store';
import IngestPage from '@/pages/ingest';
import PipelinePage from '@/pages/pipeline';
import PolicyPage from '@/pages/policy';
import ResultsPage from '@/pages/results';
import NotFound from '@/pages/not-found';
import {
  Route,
  Switch,
  useLocation,
  Router as WouterRouter,
} from 'wouter';

const queryClient = new QueryClient();

function Router() {
  return (
    <RoutedErrorBoundary>
      <RootboxShell>
        <Switch>
          <Route path="/" component={IngestPage} />
          <Route path="/results" component={ResultsPage} />
          <Route path="/pipeline" component={PipelinePage} />
          <Route path="/terms"><PolicyPage kind="terms" /></Route>
          <Route path="/privacy"><PolicyPage kind="privacy" /></Route>
          <Route component={NotFound} />
        </Switch>
      </RootboxShell>
    </RoutedErrorBoundary>
  );
}

function RoutedErrorBoundary({ children }: { children: ReactNode }) {
  const [location] = useLocation();
  return <ErrorBoundary resetKey={location}>{children}</ErrorBoundary>;
}

function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <TooltipProvider>
        <RootboxProvider>
          <WouterRouter base={import.meta.env.BASE_URL.replace(/\/$/, '')}>
            <Router />
          </WouterRouter>
        </RootboxProvider>
        <Toaster />
      </TooltipProvider>
    </QueryClientProvider>
  );
}

export default App;
