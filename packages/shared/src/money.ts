/**
 * All money is stored as integer paisa (1 PKR = 100 paisa) to avoid floating point errors.
 */
export const CURRENCY = 'PKR' as const;

export function rupeesToPaisa(rupees: number): number {
  return Math.round(rupees * 100);
}

export function paisaToRupees(paisa: number): number {
  return paisa / 100;
}

export function formatPKR(paisa: number): string {
  const rupees = paisa / 100;
  const hasFraction = paisa % 100 !== 0;
  return `Rs ${rupees.toLocaleString('en-PK', {
    minimumFractionDigits: hasFraction ? 2 : 0,
    maximumFractionDigits: 2,
  })}`;
}
