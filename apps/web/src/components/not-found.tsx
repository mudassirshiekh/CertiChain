import { Compass } from 'lucide-react';
import { Link } from 'react-router';
import { EmptyState } from './page';
import { Button } from './ui/button';

export function NotFound() {
  return (
    <div className="flex min-h-[60dvh] items-center justify-center">
      <EmptyState
        icon={Compass}
        titleAs="h1"
        title="Page not found"
        description="The page you’re looking for doesn’t exist or has moved."
        action={
          <Button asChild variant="outline">
            <Link to="/">Go home</Link>
          </Button>
        }
      />
    </div>
  );
}
