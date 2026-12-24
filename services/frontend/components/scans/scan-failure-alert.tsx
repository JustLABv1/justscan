import { formatScannerLog } from '@/lib/labels';
import { getScanFailurePresentation } from '@/lib/scan-failure';
import {
  Alert,
  AlertDescription,
  AlertDetails,
  AlertIcon,
  AlertTitle,
} from '@/components/panelui/alert';

type ScanFailureAlertProps = {
  errorMessage?: string;
  imageReference?: string;
};

export function ScanFailureAlert({ errorMessage, imageReference }: ScanFailureAlertProps) {
  const presentation = getScanFailurePresentation(errorMessage, imageReference);

  return (
    <Alert tone="destructive">
      <AlertIcon />
      <AlertTitle>{presentation.title}</AlertTitle>
      <AlertDescription>
        {presentation.description} {presentation.guidance}
      </AlertDescription>
      {errorMessage ? (
        <AlertDetails label="Technical details" className="min-w-0">
          <li className="list-none">
            <pre className="max-h-72 overflow-auto whitespace-pre-wrap break-all rounded-lg bg-muted p-3 text-xs leading-relaxed text-muted-foreground">
              {formatScannerLog(errorMessage)}
            </pre>
          </li>
        </AlertDetails>
      ) : null}
    </Alert>
  );
}
