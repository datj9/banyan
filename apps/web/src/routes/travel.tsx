import { createRoute } from '@tanstack/react-router';
import { appLayoutRoute } from '../router';
import { TravelList, TravelNew, TravelDetail } from '@/screens/travel/travel';

export const travelRoute = createRoute({
  getParentRoute: () => appLayoutRoute,
  path: '/travel',
  component: TravelList,
});

export const travelNewRoute = createRoute({
  getParentRoute: () => appLayoutRoute,
  path: '/travel/new',
  component: TravelNew,
});

export const travelDetailRoute = createRoute({
  getParentRoute: () => appLayoutRoute,
  path: '/travel/$id',
  component: TravelDetail,
});
