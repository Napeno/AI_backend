const { startChat, makeRequestWithRetry, extractResponseText } = require('./gemini.service');
const { buildChatPrompt, buildSystemInstruction, filterInternalPrompt } = require('./prompt.service');
const { buildLeakRepairPrompt, detectAnswerLeak, maskAnswerLeak } = require('./answer-leak.service');

const sendMessage = async (history, message, language = 'en', educationLevel, subjectArea, course = null, image = null) => {
  try {
    // Build user prompt from the original user message and prompts
    const userPrompt = buildChatPrompt(message, language, educationLevel, subjectArea, course);
    console.log('Using user prompt:', userPrompt);

    // Filter out system prompts from existing history
    const cleanHistory = history.filter(msg =>
      !msg.parts[0]?.text?.includes('Bạn là một người thầy thân thiện') &&
      !msg.parts[0]?.text?.includes('You are a friendly friend') &&
      !msg.parts[0]?.text?.includes('QUAN TRỌNG: Bạn KHÔNG BAO GIỜ')
    );

    // Further filter to only include roles that Gemini API accepts
    const geminiHistory = cleanHistory
      .filter(msg =>
        msg.role === 'user' || msg.role === 'model'
      )
      .map(msg => {
        // We will pass the history as is, assuming it's in the correct format
        // The image handling will be done for the CURRENT message, not past messages.
        return {
          role: msg.role,
          parts: msg.parts.map(part => ({ text: part.text })) // Assuming history parts are text for now
        };
      });

    // Gemini requires history to begin with a user turn.
    while (geminiHistory[0]?.role !== 'user') geminiHistory.shift();

    console.log('Clean history length:', cleanHistory.length);
    console.log('Gemini history length:', geminiHistory.length);

    // Start chat with the gemini-compatible history
    // Start chat with the gemini-compatible history and system instruction
    const systemInstruction = buildSystemInstruction(language, educationLevel, subjectArea, course);
    const chat = startChat(geminiHistory, systemInstruction);

    // Prepare message parts
    const messageParts = [{ text: userPrompt }];

    // Add image if provided
    if (image) {
      let buffer;
      let mimeType;
      if (image.buffer) {
        buffer = image.buffer;
        mimeType = image.mimetype || 'image/jpeg';
      } else {
        const response = await fetch(image);
        if (!response.ok) {
          const error = new Error(`Unable to read uploaded image: ${response.status}`);
          error.stage = 'read_uploaded_image';
          throw error;
        }
        buffer = Buffer.from(await response.arrayBuffer());
        mimeType = response.headers.get('content-type') || 'image/jpeg';
      }

      messageParts.push({
        inlineData: {
          data: Buffer.from(buffer).toString('base64'),
          mimeType: mimeType
        }
      });
    }

    // Send message with parts
    const result = await makeRequestWithRetry(() => chat.sendMessage(messageParts));
    console.log('Response from Gemini:', result);
    console.log('Result type:', typeof result);
    console.log('Result keys:', Object.keys(result));

    const responseText = extractResponseText(result);
    console.log('Response text:', responseText);

    let filteredResponse = filterInternalPrompt(responseText, language);
    console.log('Filtered response:', filteredResponse);

    // Normal chat must stay Socratic: if Gemini gave the full answer anyway,
    // ask it once to rewrite, then hide the leaked part as a last resort.
    const leak = detectAnswerLeak(filteredResponse, message);
    if (leak.leaked) {
      console.warn('Chat reply leaked the complete answer, asking for a guided rewrite:', leak.equations.map(item => item.text).concat(leak.mathResults));
      try {
        // startChat rebuilds the session from history on every call, so the
        // leaked turn has to be passed in explicitly.
        const repairChat = startChat([
          ...geminiHistory,
          { role: 'user', parts: [{ text: userPrompt }] },
          { role: 'model', parts: [{ text: filteredResponse }] },
        ], systemInstruction);
        const repaired = await makeRequestWithRetry(() => repairChat.sendMessage([{ text: buildLeakRepairPrompt(language, leak) }]));
        filteredResponse = filterInternalPrompt(extractResponseText(repaired), language);
      } catch (repairError) {
        console.error('Guided rewrite failed:', repairError.message);
      }
      if (detectAnswerLeak(filteredResponse, message).leaked) filteredResponse = maskAnswerLeak(filteredResponse, message);
    }

    return filteredResponse;
  } catch (error) {
    console.error('Error in sendMessage:', error);
    throw error;
  }
};

module.exports = {
  sendMessage,
};
