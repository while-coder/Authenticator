<template>
  <details class="totp-options full-width">
    <summary>高级参数</summary>
    <div class="totp-fields">
      <label class="field">算法<select name="algorithm"><option>SHA1</option><option>SHA256</option><option>SHA512</option></select></label>
      <label class="field">位数<select name="digits"><option>6</option><option>7</option><option>8</option></select></label>
      <label class="field">周期（秒）<input name="period" type="number" required min="1" max="3600" value="30"></label>
    </div>
  </details>
</template>
