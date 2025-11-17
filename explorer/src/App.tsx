import { useEffect, useState, type ReactNode } from 'react';
import { QueryClient, QueryClientProvider, useQuery } from '@tanstack/react-query';
import axios from 'axios';
import { SigningStargateClient, coins } from '@cosmjs/stargate';
import { DirectSecp256k1HdWallet } from '@cosmjs/proto-signing';
import './App.css';

// 可选的地址->昵称映射，便于前端展示本地 key 名称。
const KNOWN_LABELS: Record<string, string> = {
  // 示例：'cosmos17uja680gufqcv50rq83ywcuure0q3j3rx6ezy6': 'alice',
};
import { CHAIN_ID, DEFAULT_FEE, DENOM, DISPLAY_DENOM, REST_ENDPOINT, RPC_ENDPOINT, FAUCET_MNEMONIC, FAUCET_FROM_ADDRESS, FAUCET_AMOUNT } from './config';

const queryClient = new QueryClient();

export default function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <Explorer />
    </QueryClientProvider>
  );
}

type TendermintStatus = {
  node_info?: { moniker?: string };
  sync_info?: { latest_block_height?: string; latest_block_time?: string };
};

type BlockResult = {
  block_id?: { hash?: string };
  block?: { header?: { height?: string; time?: string; proposer_address?: string } };
};

type AccountResponse = { address?: string; '@type'?: string };
type AccountWithBalance = AccountResponse & { balance?: string; label?: string };
type StakingValidator = { operator_address?: string; description?: { moniker?: string }; status?: string; tokens?: string };

function Explorer() {
  const [walletAddress, setWalletAddress] = useState('');
  const [walletMnemonic, setWalletMnemonic] = useState('');
  const [txClient, setTxClient] = useState<SigningStargateClient | null>(null);
  const [createUserLoading, setCreateUserLoading] = useState(false);
  const [importing, setImporting] = useState(false);
  const [transferTo, setTransferTo] = useState('');
  const [transferAmount, setTransferAmount] = useState('');
  const [transferMemo, setTransferMemo] = useState('');
  const [transferMessage, setTransferMessage] = useState('');
  const [faucetMessage, setFaucetMessage] = useState('');
  const [faucetLoading, setFaucetLoading] = useState(false);

  const statusQuery = useQuery({
    queryKey: ['status'],
    queryFn: fetchStatus,
    refetchInterval: 10000,
  });

  const accountsQuery = useQuery({
    queryKey: ['accounts'],
    queryFn: fetchAccountsWithBalance,
    refetchInterval: 15000,
  });

  const validatorsQuery = useQuery({
    queryKey: ['validators'],
    queryFn: fetchValidators,
    refetchInterval: 20000,
  });

  const [blockHeight, setBlockHeight] = useState('');
  const blockQuery = useQuery({
    queryKey: ['block', blockHeight],
    queryFn: () => fetchBlock(blockHeight),
    enabled: false,
  });

  useEffect(() => {
    const latest = statusQuery.data?.sync_info?.latest_block_height;
    if (latest && !blockHeight) {
      setBlockHeight(latest);
    }
  }, [statusQuery.data, blockHeight]);

  useEffect(() => {
    if (blockHeight && !blockQuery.data && !blockQuery.isFetching) {
      void blockQuery.refetch();
    }
  }, [blockHeight, blockQuery]);

  // 创建用户：本地生成助记词钱包并连接 RPC 以便上链签名。
  const handleCreateUser = async () => {
    setCreateUserLoading(true);
    setTransferMessage('');
    try {
      const wallet = await DirectSecp256k1HdWallet.generate(24, { prefix: 'cosmos' });
      const [account] = await wallet.getAccounts();
      const client = await SigningStargateClient.connectWithSigner(RPC_ENDPOINT, wallet);
      setTxClient(client);
      setWalletAddress(account.address);
      // 记录助记词以便用户保存
      setWalletMnemonic(wallet.mnemonic);
    } catch (err) {
      setTransferMessage(err instanceof Error ? err.message : String(err));
    } finally {
      setCreateUserLoading(false);
    }
  };

  // 导入已有助记词：让用户能带上已有钱包进行转账操作。
  const handleImportMnemonic = async () => {
    if (!walletMnemonic.trim()) {
      setTransferMessage('请输入要导入的助记词');
      return;
    }
    setImporting(true);
    setTransferMessage('');
    try {
      const wallet = await DirectSecp256k1HdWallet.fromMnemonic(walletMnemonic.trim(), {
        prefix: 'cosmos',
      });
      const [account] = await wallet.getAccounts();
      const client = await SigningStargateClient.connectWithSigner(RPC_ENDPOINT, wallet);
      setTxClient(client);
      setWalletAddress(account.address);
    } catch (err) {
      setTransferMessage(err instanceof Error ? err.message : String(err));
    } finally {
      setImporting(false);
    }
  };


  // 领取测试币：从预配置的水龙头账户向当前钱包转账，方便后续体验。
  const handleFaucet = async () => {
    if (!walletAddress) {
      setFaucetMessage('请先创建或导入一个钱包');
      return;
    }
    if (!FAUCET_MNEMONIC) {
      setFaucetMessage('请在 .env 设置 VITE_FAUCET_MNEMONIC 提供打款账户');
      return;
    }
    setFaucetLoading(true);
    setFaucetMessage('打款中...');
    try {
      const faucetWallet = await DirectSecp256k1HdWallet.fromMnemonic(FAUCET_MNEMONIC, { prefix: 'cosmos' });
      const [faucetAccount] = await faucetWallet.getAccounts();
      const fromAddr = FAUCET_FROM_ADDRESS || faucetAccount.address;
      const client = await SigningStargateClient.connectWithSigner(RPC_ENDPOINT, faucetWallet);
      const res = await client.sendTokens(fromAddr, walletAddress, coins(FAUCET_AMOUNT, DENOM), DEFAULT_FEE, 'faucet transfer');
      setFaucetMessage(`打款成功：${res.transactionHash}`);
      await accountsQuery.refetch();
    } catch (err) {
      setFaucetMessage(err instanceof Error ? err.message : String(err));
    } finally {
      setFaucetLoading(false);
    }
  };

  // 用户转账：使用 SigningStargateClient 发送链上转账交易。
  const handleTransfer = async () => {
    if (!txClient || !walletAddress) {
      setTransferMessage('请先创建/导入账户并连接 RPC');
      return;
    }
    if (!transferTo || !transferAmount) {
      setTransferMessage('请输入收款地址和数量');
      return;
    }
    setTransferMessage('发送中...');
    try {
      const amount = coins(transferAmount, DENOM);
      const res = await txClient.sendTokens(walletAddress, transferTo, amount, DEFAULT_FEE, transferMemo);
      setTransferMessage(`交易成功：${res.transactionHash}`);
    } catch (err) {
      setTransferMessage(err instanceof Error ? err.message : String(err));
    }
  };

  const status = statusQuery.data;
  const latestHeight = status?.sync_info?.latest_block_height;

  return (
    <div className="page">
      <header className="hero">
        <div>
          <p className="eyebrow">KKChain 区块浏览器（React + Vite + TS）</p>
          <h1>链上实时概况</h1>
          <p className="muted">
            RPC: {RPC_ENDPOINT} · REST: {REST_ENDPOINT} · 链 ID: {CHAIN_ID}
          </p>
        </div>
        <div className="status-card">
          <p>最新高度</p>
          <strong className="big">{latestHeight ?? '--'}</strong>
          <p className="muted">最后出块时间：{formatDate(status?.sync_info?.latest_block_time)}</p>
        </div>
      </header>

      <section className="grid">
        <Card title="创建/导入用户">
          <p className="muted">生成或导入助记词，后续转账将使用该钱包签名。</p>
          <div className="actions">
            <button onClick={handleCreateUser} disabled={createUserLoading}>
              {createUserLoading ? '创建中...' : '创建新用户'}
            </button>
            <button onClick={handleImportMnemonic} disabled={importing}>
              {importing ? '导入中...' : '导入助记词'}
            </button>
          </div>
          <label className="field">
            <span>当前地址</span>
            <input value={walletAddress} readOnly placeholder="cosmos1..." />
          </label>
          <label className="field">
            <span>助记词（会在创建后展示，记得妥善保存）</span>
            <textarea
              value={walletMnemonic}
              onChange={(e) => setWalletMnemonic(e.target.value)}
              rows={6}
              placeholder="用于导入/备份的钱包助记词"
            />
          </label>
        </Card>

        <Card title="用户转账">
          <div className="inline-panel">
            <strong>为当前钱包分配测试代币</strong>
            <p className="muted">使用配置的水龙头助记词，分配固定代币。</p>
            <div className="actions">
              <button onClick={handleFaucet} disabled={faucetLoading || !walletAddress}>
                {faucetLoading ? '打款中...' : '领取测试币'}
              </button>
            </div>
            {faucetMessage && <p className="muted">{faucetMessage}</p>}
          </div>

          <p className="muted">向任意地址发送 {DISPLAY_DENOM}，默认费用 {DEFAULT_FEE.gas} gas。</p>
          <label className="field">
            <span>收款地址</span>
            <input value={transferTo} onChange={(e) => setTransferTo(e.target.value)} placeholder="cosmos1..." />
          </label>
          <label className="field">
            <span>数量（最小单位 {DENOM}）</span>
            <input value={transferAmount} onChange={(e) => setTransferAmount(e.target.value)} placeholder="例如 100000" />
          </label>
          <label className="field">
            <span>备注（可选）</span>
            <input value={transferMemo} onChange={(e) => setTransferMemo(e.target.value)} placeholder="memo" />
          </label>
          <button className="primary" onClick={handleTransfer}>
            发送转账
          </button>
          {transferMessage && <p className="muted">{transferMessage}</p>}
        </Card>

        <Card title="账户列表">
          <p className="muted">仅展示普通账户（BaseAccount）并附带余额。</p>
          {accountsQuery.isLoading ? (
            <p>加载中...</p>
          ) : (
            <div className="list">
              {accountsQuery.data?.map((acct: AccountWithBalance) => (
                <div key={acct.address} className="list-item">
                  <div>
                    <p className="mono">{acct.label ? `${acct.label} (${acct.address})` : acct.address}</p>
                    <p className="muted">
                      余额：{acct.balance ?? '未知'} {DISPLAY_DENOM}
                    </p>
                  </div>
                </div>
              )) ?? <p>暂无数据</p>}
            </div>
          )}
        </Card>

        <Card title="矿工/验证人状态">
          <p className="muted">查询当前出块验证人信息，便于排查节点状态。</p>
          {validatorsQuery.isLoading ? (
            <p>加载中...</p>
          ) : (
            <div className="list">
              {validatorsQuery.data?.map((val: any, idx: number) => (
                <div key={val.address ?? val.operator_address ?? idx} className="list-item">
                  <div>
                    <p className="mono">{val.address ?? val.operator_address}</p>
                    <p className="muted">投票权 {val.voting_power ?? val.tokens ?? '未知'}</p>
                  </div>
                </div>
              )) ?? <p>暂无数据</p>}
            </div>
          )}
          <div className="actions">
            <button onClick={() => validatorsQuery.refetch()}>刷新验证人</button>
          </div>
        </Card>

        <Card title="区块高度与区块信息">
          <p className="muted">从 Tendermint RPC 拉取指定高度的区块详情。</p>
          <label className="field">
            <span>区块高度（留空默认最新）</span>
            <input value={blockHeight} onChange={(e) => setBlockHeight(e.target.value)} />
          </label>
          <div className="actions">
            <button onClick={() => blockQuery.refetch()}>获取区块</button>
          </div>
          {blockQuery.isFetching && <p>查询中...</p>}
          {blockQuery.data && (
            <div className="list">
              <div className="list-item">
                <p className="muted">高度</p>
                <p className="mono">{blockQuery.data.block?.header?.height}</p>
              </div>
              <div className="list-item">
                <p className="muted">哈希</p>
                <p className="mono">{blockQuery.data.block_id?.hash}</p>
              </div>
              <div className="list-item">
                <p className="muted">提议者</p>
                <p className="mono">{blockQuery.data.block?.header?.proposer_address}</p>
              </div>
              <div className="list-item">
                <p className="muted">时间</p>
                <p className="mono">{blockQuery.data.block?.header?.time}</p>
              </div>
            </div>
          )}
        </Card>
      </section>
    </div>
  );
}

function Card({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="card">
      <div className="card-head">
        <h3>{title}</h3>
      </div>
      {children}
    </div>
  );
}

async function fetchStatus(): Promise<TendermintStatus> {
  const { data } = await axios.get(`${RPC_ENDPOINT}/status`);
  return data.result ?? data;
}

async function fetchBlock(height?: string): Promise<BlockResult> {
  const query = height ? `/block?height=${height}` : '/block';
  const { data } = await axios.get(`${RPC_ENDPOINT}${query}`);
  return data.result ?? data;
}

// 账户列表：仅保留 BaseAccount，并补充余额方便用户查看。
async function fetchAccountsWithBalance(): Promise<AccountWithBalance[]> {
  const { data } = await axios.get(`${REST_ENDPOINT}/cosmos/auth/v1beta1/accounts`);
  const accounts: AccountResponse[] = data.accounts ?? [];

  // 过滤掉模块账户，保留普通 BaseAccount。
  const baseAccounts = accounts.filter((acct) => (acct['@type'] ?? '').includes('BaseAccount'));

  // 并行查询余额；失败时仅返回地址，并附加已知标签。
  const withBalances = await Promise.all(
    baseAccounts.map(async (acct) => {
      const label = acct.address ? KNOWN_LABELS[acct.address] : undefined;
      try {
        const { data: balanceData } = await axios.get(
          `${REST_ENDPOINT}/cosmos/bank/v1beta1/balances/${acct.address}`
        );
        const maybeAmount = balanceData?.balances?.find((b: any) => b?.denom === DENOM)?.amount;
        return { ...acct, balance: maybeAmount, label } as AccountWithBalance;
      } catch {
        return { ...acct, label } as AccountWithBalance;
      }
    })
  );

  return withBalances;
}

// 矿工操作：优先从 staking 模块获取绑定的验证人（含 moniker/status/tokens）；失败则回落到 Tendermint.
async function fetchValidators(): Promise<StakingValidator[]> {
  try {
    const { data } = await axios.get(`${REST_ENDPOINT}/cosmos/staking/v1beta1/validators?status=BOND_STATUS_BONDED`);
    return data.validators ?? [];
  } catch (err) {
    const { data } = await axios.get(`${RPC_ENDPOINT}/validators`);
    return (
      data.result?.validators?.map((v: any) => ({
        operator_address: v.address,
        tokens: v.voting_power,
        status: 'bonded',
      })) ?? []
    );
  }
}

function formatDate(value?: string): string {
  if (!value) return '--';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return value;
  const pad = (n: number) => n.toString().padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}
