import { useQuery } from '@tanstack/react-query';
import { apiFetch } from '@/lib/api';

export const DATE_FORMATS = ['DD/MM/YYYY', 'MM/DD/YYYY', 'YYYY-MM-DD', 'D MMM YYYY'] as const;
export type DateFormat = (typeof DATE_FORMATS)[number];

const DEFAULT_DATE_FORMAT: DateFormat = 'DD/MM/YYYY';
const MONTH_NAMES = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
];

interface EmployeeMeResponse {
  employee: {
    dateFormat?: DateFormat | null;
  } | null;
}

function padDatePart(value: number): string {
  return String(value).padStart(2, '0');
}

function parseDateInput(input: Date | string): Date | null {
  const parsedDate = input instanceof Date ? input : new Date(input);
  if (Number.isNaN(parsedDate.getTime())) return null;
  return parsedDate;
}

export function formatDate(input: Date | string | null | undefined, fmt: DateFormat): string {
  if (input === null || input === undefined) return '';

  const parsedDate = parseDateInput(input);
  if (!parsedDate) return typeof input === 'string' ? input : '';

  const day = parsedDate.getDate();
  const month = parsedDate.getMonth() + 1;
  const year = parsedDate.getFullYear();

  if (fmt === 'MM/DD/YYYY') return `${padDatePart(month)}/${padDatePart(day)}/${year}`;
  if (fmt === 'YYYY-MM-DD') return `${year}-${padDatePart(month)}-${padDatePart(day)}`;
  if (fmt === 'D MMM YYYY') return `${day} ${MONTH_NAMES[month - 1]} ${year}`;
  return `${padDatePart(day)}/${padDatePart(month)}/${year}`;
}

export function useDateFormat(): DateFormat {
  const { data } = useQuery({
    queryKey: ['employees', 'me'],
    queryFn: () => apiFetch<EmployeeMeResponse>('/employees/me'),
    staleTime: 60_000,
  });

  return data?.employee?.dateFormat ?? DEFAULT_DATE_FORMAT;
}
