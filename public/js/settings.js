'use strict';

/* ==========================================================================
   Business settings: collect form -> PUT /api/settings, logo upload as
   data URL, change password -> POST /api/auth/change-password.
   ========================================================================== */

(() => {
  const { $, api, toast } = window.App;

  /* ---------------- logo ---------------- */
  const logoInput = $('#logo-input');
  const logoPreview = $('#logo-preview');
  const logoField = $('#logoDataUrl');
  const PLACEHOLDER = logoPreview.src;

  logoInput.addEventListener('change', () => {
    const file = logoInput.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const raw = String(reader.result || '');
      // Keep small PNG/JPEG as-is; convert WebP or large images to PNG/JPEG so PDF & bills always render it
      if (/^data:image\/(png|jpe?g);base64,/.test(raw) && raw.length <= 200000) {
        logoField.value = raw;
        logoPreview.src = raw;
        toast('Logo loaded. Press "Save Settings" to apply.', 'info');
        return;
      }
      const img = new Image();
      img.onload = () => {
        const maxDim = 320;
        const scale = Math.min(1, maxDim / Math.max(img.width || 1, img.height || 1));
        const w = Math.max(1, Math.round(img.width * scale));
        const h = Math.max(1, Math.round(img.height * scale));
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        ctx.drawImage(img, 0, 0, w, h);
        let out = canvas.toDataURL('image/png');
        if (out.length > 200000) out = canvas.toDataURL('image/jpeg', 0.85);
        if (out.length > 215000) {
          toast('Logo too large even after compression. Please use a smaller image.', 'error');
          logoInput.value = '';
          return;
        }
        logoField.value = out;
        logoPreview.src = out;
        toast('Logo loaded. Press "Save Settings" to apply.', 'info');
      };
      img.onerror = () => toast('Could not decode the image file.', 'error');
      img.src = raw;
    };
    reader.onerror = () => toast('Could not read the image file.', 'error');
    reader.readAsDataURL(file);
  });

  $('#logo-remove').addEventListener('click', () => {
    logoField.value = '';
    logoPreview.src = PLACEHOLDER;
    logoInput.value = '';
  });

  /* ---------------- save settings ---------------- */
  $('#settings-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const errBox = $('#settings-error');
    errBox.classList.add('hidden');

    const payload = {
      businessName: $('#businessName').value.trim(),
      gstin: $('#gstin').value.trim().toUpperCase(),
      pan: $('#pan').value.trim().toUpperCase(),
      drugLicenseNo: $('#drugLicenseNo').value.trim(),
      phone: $('#phone').value.trim(),
      email: $('#email').value.trim(),
      bankName: $('#bankName').value.trim(),
      bankAccountNo: $('#bankAccountNo').value.trim(),
      bankIfsc: $('#bankIfsc').value.trim().toUpperCase(),
      bankBranch: $('#bankBranch').value.trim(),
      address: {
        addressLine1: $('#addressLine1').value.trim(),
        addressLine2: $('#addressLine2').value.trim(),
        city: $('#city').value.trim(),
        state: $('#state').value.trim(),
        stateCode: $('#stateCode').value.trim().toUpperCase(),
        pincode: $('#pincode').value.trim(),
      },
      invoicePrefix: $('#invoicePrefix').value.trim(),
      invoicePadding: Number($('#invoicePadding').value),
      nextInvoiceNumber: Number($('#nextInvoiceNumber').value),
      defaultTaxMode: $('#defaultTaxMode').value,
      defaultRoundOff: $('#defaultRoundOff').checked,
      termsText: $('#termsText').value.trim(),
      thankYouText: $('#thankYouText').value.trim(),
      logoDataUrl: logoField.value,
    };

    if (!payload.businessName) {
      errBox.textContent = 'Business name is required.';
      errBox.classList.remove('hidden');
      return;
    }

    const btn = $('#settings-save-btn');
    btn.disabled = true;
    try {
      await api('/api/settings', { method: 'PUT', body: payload });
      toast('Settings saved', 'success');
      setTimeout(() => location.reload(), 700); // refresh topbar business name
    } catch (err) {
      btn.disabled = false;
      errBox.textContent = err.message === 'network' ? 'Network error. Please try again.' : err.message;
      errBox.classList.remove('hidden');
    }
  });

  /* ---------------- change password ---------------- */
  $('#password-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const errBox = $('#password-error');
    errBox.classList.add('hidden');

    const currentPassword = $('#currentPassword').value;
    const newPassword = $('#newPassword').value;
    const confirmPassword = $('#confirmPassword').value;

    if (!currentPassword || !newPassword) {
      errBox.textContent = 'Both password fields are required.';
      errBox.classList.remove('hidden');
      return;
    }
    if (newPassword !== confirmPassword) {
      errBox.textContent = 'New passwords do not match.';
      errBox.classList.remove('hidden');
      return;
    }

    const btn = $('#password-save-btn');
    btn.disabled = true;
    try {
      await api('/api/auth/change-password', { method: 'POST', body: { currentPassword, newPassword, confirmPassword } });
      toast('Password updated', 'success');
      $('#password-form').reset();
    } catch (err) {
      if (err.message !== 'network') {
        errBox.textContent = err.message;
        errBox.classList.remove('hidden');
      }
    } finally {
      btn.disabled = false;
    }
  });
})();
