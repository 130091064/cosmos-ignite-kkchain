export const RPC_ENDPOINT = import.meta.env.VITE_RPC_ENDPOINT;
export const REST_ENDPOINT = import.meta.env.VITE_REST_ENDPOINT;
export const CHAIN_ID = import.meta.env.VITE_CHAIN_ID;
export const DENOM = import.meta.env.VITE_DENOM;
export const DISPLAY_DENOM = import.meta.env.VITE_DISPLAY_DENOM;

export const DEFAULT_FEE = {
  amount: [{ amount: "2000", denom: DENOM }],
  gas: "200000",
};

export const FAUCET_MNEMONIC = import.meta.env.VITE_FAUCET_MNEMONIC;
export const FAUCET_FROM_ADDRESS = import.meta.env.VITE_FAUCET_FROM_ADDRESS;
export const FAUCET_AMOUNT = import.meta.env.VITE_FAUCET_AMOUNT;
