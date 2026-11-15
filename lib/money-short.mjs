export function moneyShort(vnd) {
  if (!Number.isInteger(vnd) || vnd <= 0) return null;
  if (vnd < 1000) return `${vnd}đ`;

  const decimal = (units) => `${Math.floor(units / 10)}${units % 10 ? `,${units % 10}` : ''}`;
  if (vnd < 10000) return `${decimal(Math.floor(vnd / 100))}K`;
  if (vnd < 1000000) return `${Math.floor(vnd / 1000)}K`;
  if (vnd < 1000000000) return `${decimal(Math.floor(vnd / 100000))} triệu`;
  return `${decimal(Math.floor(vnd / 100000000))} tỷ`;
}
