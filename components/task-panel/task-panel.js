Component({
  properties: {
    show: { type: Boolean, value: false },
    creditMode: { type: Boolean, value: false },
    processing: { type: Boolean, value: false },
    taskActionProcessingCode: { type: String, value: '' },
    checkinStatus: { type: Object, value: {} },
    checkinLoading: { type: Boolean, value: false },
    checkinLoaded: { type: Boolean, value: false },
    checkinError: { type: String, value: '' },
    tasksLoading: { type: Boolean, value: false },
    tasksError: { type: String, value: '' },
    tasks: { type: Array, value: [] },
  },
  methods: {
    onRetry() { this.triggerEvent('retry'); },
    onClose() { this.triggerEvent('close'); },
    onCheckin() { this.triggerEvent('checkin'); },
    onClaim() { this.triggerEvent('claim'); },
    onDoTask(e) { this.triggerEvent('dotask', { task: e.currentTarget.dataset.task }); },
  }
});
