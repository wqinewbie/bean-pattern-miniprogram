const { TEMP_EXTERNAL_API_BETA } = require('../../utils/config');

Page({
  data: {
    helpFaqs: [],
  },

  onLoad() {
    this.loadHelpFaqs();
  },

  loadHelpFaqs() {
    if (TEMP_EXTERNAL_API_BETA === true) {
      this.setData({ helpFaqs: [
        {
          question: '如何开始创建拼豆图纸？',
          answer: '在“制作”中选择“直接转图”上传图片，拖拽、缩放确认裁剪范围后生成图纸。AI 生成体验版也从上传图片开始，当前仅使用国内服务；选图与裁剪仅预览，确认风格、所需积分并点击“生成”后才开始处理。先查看 AI 预览，再主动制作拼豆图纸。',
        },
        {
          question: 'AI 体验如何使用积分？',
          answer: 'AI 体验向白名单限量开放，使用服务端发放的赠送积分。选择风格后可查看所需积分和可用余额，再点击“生成”。本版本充值和支付暂未开放。',
        },
        {
          question: '生成的图纸可以编辑吗？',
          answer: '图纸生成完成后，可在结果页进入画板编辑，方形和矩形图纸都支持。修改后另存为新作品，原图纸和拼豆进度保留。AI 图纸仍为体验结果，制作前请核对效果与色号。',
        },
        {
          question: '如何查看和保存结果？',
          answer: '可查看原图、拼豆效果图和色号图，在本人历史中重新打开结果。按页面按钮并授权后可保存图片到相册；AI 效果图和色号图保留体验标识。本版本不提供一键生成分享海报。',
        },
      ] });
      return;
    }
    this.setData({
      helpFaqs: [
        {
          question: '如何开始创建我的第一个拼豆图纸？',
          answer: '您可以选择"图片转图纸"上传照片，或使用"AI一键生成"输入文字描述，系统会自动为您生成拼豆图纸。',
        },
        {
          question: '什么是魔法值？如何获取？',
          answer: '魔法值用于生成AI图纸和使用高级功能。您可以通过每日签到、完成任务或充值会员获得魔法值。',
        },
        {
          question: '生成的图纸可以修改吗？',
          answer: '可以！点击图纸进入预览页面后，可以进行颜色替换、尺寸调整等编辑操作。',
        },
        {
          question: '如何保存和分享我的作品？',
          answer: '在预览页面点击"保存"可将图纸保存到"我的图纸"，点击"分享"可生成海报分享给好友。',
        },
      ],
    });
  },

  // 客服功能已通过 <button open-type="contact"> 接入

  onBack() {
    wx.navigateBack({ fail: () => wx.switchTab({ url: '/pages/profile/profile' }) });
  },
});
