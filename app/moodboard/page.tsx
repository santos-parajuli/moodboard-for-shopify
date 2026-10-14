
<div class="moodboard-page-wrapper">
  <iframe
    id="moodboard-iframe"
    src="https://tonicmoodboard.netlify.app/moodboard"
    title="Moodboard App"
    loading="lazy"
  ></iframe>
</div>

<script>
  (function () {
    const iframe = document.getElementById("moodboard-iframe");

    if (!iframe) return;

    const params = new URLSearchParams(window.location.search);
    const productIds = params.get("product_ids");
    const productId = params.get("product_id");

    const moodboardUrl = new URL(
      "https://tonicmoodboard.netlify.app/moodboard"
    );

    // Support multiple products.
    if (productIds) {
      moodboardUrl.searchParams.set("product_ids", productIds);
    }

    // Keep compatibility with existing single-product links.
    if (productId) {
      moodboardUrl.searchParams.set("product_id", productId);
    }

    iframe.src = moodboardUrl.toString();
  })();
</script>

<style>
  .moodboard-page-wrapper {
    width: 100%;
    max-width: 100%;
    margin: 0 auto;
    padding: 20px 15px;
  }

  #moodboard-iframe {
    display: block;
    width: 100%;
    height: 80vh;
    min-height: 600px;
    border: none;
    border-radius: 8px;
  }
</style>
