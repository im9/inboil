<script lang="ts">
  /**
   * Replaces the app on the retired custom domain while this browser still has
   * data to move (see domainMove.ts). The tap is required: browsers only let a
   * page open another tab from a user gesture.
   */
  import { lang } from '../state.svelte.ts'
  import { moveAll, MoveError } from '../domainMove.ts'
  import { APP_ORIGIN } from '../siteUrls.ts'

  interface Props {
    onstay: () => void
  }
  let { onstay }: Props = $props()

  const isJa = $derived(lang.value === 'ja')
  let status = $state<'idle' | 'moving' | 'done' | 'error'>('idle')
  let problem = $state('')

  function describe(e: unknown): string {
    const reason = e instanceof MoveError ? e.reason : null
    if (reason === 'blocked') return isJa ? '新しいタブがブロックされました。ポップアップを許可してください。' : 'The new tab was blocked. Please allow pop-ups.'
    if (reason === 'timeout') return isJa ? '新しいタブから応答がありませんでした。' : 'The new tab did not answer.'
    console.warn('[move] failed:', e)
    return isJa ? 'データを読み出せませんでした。' : 'Your data could not be read.'
  }

  async function start() {
    status = 'moving'
    problem = ''
    try {
      const failed = await moveAll()
      if (failed.length > 0) {
        problem = (isJa ? '移せなかったデータ: ' : 'Could not move: ') + failed.join(', ')
        status = 'error'
      } else {
        status = 'done'
      }
    } catch (e) {
      problem = describe(e)
      status = 'error'
    }
  }
</script>

<main class="move-page">
  <div class="move-card">
    <h1 class="move-title">{isJa ? 'inboil は引っ越しました' : 'inboil has moved'}</h1>
    <p class="move-url">{APP_ORIGIN.replace('https://', '')}</p>
    <p class="move-msg" role="status">
      {#if status === 'moving'}
        {isJa ? '曲とサンプルを移しています。このタブを閉じないでください。' : 'Moving your songs and samples. Keep this tab open.'}
      {:else if status === 'done'}
        {isJa ? '引っ越しが終わりました。新しいタブで続きをどうぞ。このタブは閉じて大丈夫です。' : 'All done. Carry on in the new tab. You can close this one.'}
      {:else}
        {isJa ? '保存した曲とサンプルも、そのまま新しいアドレスへ移します。' : 'Your saved songs and samples will come along to the new address.'}
      {/if}
    </p>
    {#if problem}<p class="move-problem" role="alert">{problem}</p>{/if}
    {#if status === 'idle' || status === 'error'}
      <button class="move-btn primary" onclick={start}>
        {status === 'error' ? (isJa ? 'もう一度試す' : 'TRY AGAIN') : (isJa ? '新しい inboil を開く' : 'OPEN THE NEW INBOIL')}
      </button>
    {/if}
    {#if status === 'error'}
      <button class="move-btn" onclick={onstay}>{isJa ? 'ここで開いて書き出す' : 'OPEN HERE TO EXPORT'}</button>
    {/if}
  </div>
</main>

<style>
  .move-page {
    height: 100dvh;
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 16px;
    background: var(--color-bg);
  }
  .move-card {
    background: var(--color-fg);
    padding: 16px;
    max-width: 340px;
    width: 100%;
  }
  .move-title {
    font-family: var(--font-display);
    font-size: 28px; /* display: page title, same as welcome title */
    font-weight: normal;
    letter-spacing: 0.04em;
    color: var(--dz-text-strong);
    margin: 0 0 4px;
  }
  .move-url {
    font-family: var(--font-data);
    font-size: var(--fs-base);
    font-weight: 700;
    color: var(--dz-text-strong);
    margin: 0 0 16px;
  }
  .move-msg,
  .move-problem {
    font-size: var(--fs-base);
    line-height: 1.5;
    color: var(--dz-text-strong);
    margin: 0 0 16px;
  }
  .move-problem {
    color: var(--color-salmon);
    overflow-wrap: anywhere;
  }
  .move-btn {
    display: block;
    width: 100%;
    font-size: var(--fs-base);
    font-weight: 700;
    letter-spacing: 0.04em;
    padding: 12px 16px;
    border: 1px solid var(--dz-border);
    background: transparent;
    color: var(--dz-text-strong);
    cursor: pointer;
  }
  .move-btn + .move-btn {
    margin-top: 8px;
  }
  .move-btn:hover {
    border-color: var(--dz-border-strong);
  }
  .move-btn.primary {
    background: var(--color-olive);
    border-color: var(--color-olive);
    color: var(--color-bg);
  }
</style>
