<script lang="ts">
  /**
   * Shown in the new tab while data arrives from the retired domain.
   * Must not import state.svelte.ts: that reads prefs, which have not arrived yet.
   */
  const isJa = navigator.language.startsWith('ja')
</script>

<main class="move-receiving" role="status">
  {isJa ? '曲とサンプルを受け取っています。このまま少しお待ちください。' : 'Receiving your songs and samples. This will only take a moment.'}
</main>

<style>
  .move-receiving {
    height: 100dvh;
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 16px;
    background: var(--color-bg);
    color: var(--color-fg);
    font-size: var(--fs-base);
    line-height: 1.5;
    text-align: center;
  }
</style>
