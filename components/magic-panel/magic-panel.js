Component({
  properties: {
    show: { type: Boolean, value: false },
    magicCount: { type: Number, value: 0 },
    creditMode: { type: Boolean, value: false },
    creditWallet: { type: Object, value: null },
    creditLoading: { type: Boolean, value: false },
    walletError: { type: String, value: '' },
    isVip: { type: Boolean, value: false },
  },
  methods: {
    onClose() { this.triggerEvent('close'); },
    onTask() { this.triggerEvent('task'); },
    onRefresh() { this.triggerEvent('refresh'); },
    onVip() { this.triggerEvent('vip'); },
    onCards() { this.triggerEvent('cards'); },
  }
});
